package live.blockscope.alerts;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.UUID;

final class AppInstaller {
    static final String ACTION = BuildConfig.APPLICATION_ID + ".INSTALL_CHANGED";
    static final String RESULT = BuildConfig.APPLICATION_ID + ".INSTALL_RESULT";
    static final long LIFETIME = 15 * 60 * 1000L;
    private static final String CHANNEL = "app-install-v1";
    private static final Object LOCK = new Object();
    private static SharedPreferences prefs(Context context) { return context.getSharedPreferences("app-install", Context.MODE_PRIVATE); }
    private static PackageInstaller installer(Context context) { return context.getPackageManager().getPackageInstaller(); }
    @SuppressWarnings("deprecation") private static long installedVersion(Context context) throws Exception {
        android.content.pm.PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }
    private static boolean active(String state) { return "preparing".equals(state) || "committed".equals(state) || "confirmation".equals(state); }
    private static void changed(Context context) { context.sendBroadcast(new Intent(ACTION).setPackage(context.getPackageName())); }
    private static String source(Context context) {
        try {
            if (Build.VERSION.SDK_INT < 30) return "unavailable";
            android.content.pm.InstallSourceInfo info = context.getPackageManager().getInstallSourceInfo(context.getPackageName());
            return safePackage(info.getInstallingPackageName()) + " / " + safePackage(info.getInitiatingPackageName());
        } catch (Exception ignored) { return "unavailable"; }
    }
    private static String safePackage(String value) { return value != null && value.matches("[A-Za-z0-9_.]{1,180}") ? value : "unknown"; }
    static Intent legacyIntent(Context context, File file) {
        Uri uri = androidx.core.content.FileProvider.getUriForFile(context, context.getPackageName() + ".updates", file);
        Intent intent = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.setClipData(android.content.ClipData.newRawUri("APK update", uri)); return intent;
    }
    static PackageInstaller.SessionParams parameters(Context context, AppUpdates.Release release) {
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName()); params.setSize(release.size);
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        // Do not replay a grant/denial snapshot: the user can change access in Settings
        // while the separate system confirmation window is open.
        if (Build.VERSION.SDK_INT >= 34) params.setPermissionState(Manifest.permission.USE_FULL_SCREEN_INTENT, PackageInstaller.SessionParams.PERMISSION_STATE_DEFAULT);
        return params;
    }
    static long cancellationRevision(Context context) { synchronized (LOCK) { return prefs(context).getLong("cancelRevision", 0); } }
    private static void requireCurrent(Context context, long revision) {
        if (prefs(context).getLong("cancelRevision", 0) != revision) throw new IllegalStateException("install_cancelled");
    }
    // Called only on the file executor. Verification and staging never wait on server synchronization.
    static void start(Context context, File file, AppUpdates.Release release, long revision) throws Exception {
        if (Build.VERSION.SDK_INT < 34) throw new IllegalStateException("session_not_supported");
        synchronized (LOCK) { requireCurrent(context, revision); }
        AppUpdates.verify(context, file, release, installedVersion(context));
        boolean allowed = LockAlerts.systemAllowed(context); int id = -1; String nonce = UUID.randomUUID().toString();
        synchronized (LOCK) {
            reconcile(context);
            requireCurrent(context, revision);
            if (active(prefs(context).getString("state", ""))) throw new IllegalStateException("install_in_progress");
            for (PackageInstaller.SessionInfo old : installer(context).getMySessions()) {
                if (context.getPackageName().equals(old.getAppPackageName())) try { installer(context).abandonSession(old.getSessionId()); } catch (RuntimeException ignored) { }
            }
            if (!prefs(context).edit().clear().putString("state", "preparing").putString("method", "permission-neutral-session")
                .putString("nonce", nonce).putLong("cancelRevision", revision)
                .putLong("startedAt", System.currentTimeMillis()).putLong("beforeVersion", installedVersion(context))
                .putInt("targetVersion", release.versionCode).putString("targetName", release.versionName)
                .putBoolean("beforeAllowed", allowed).putString("beforeSource", source(context)).commit()) throw new IllegalStateException("install_state_failed");
        }
        try {
            id = installer(context).createSession(parameters(context, release));
            synchronized (LOCK) {
                if (!nonce.equals(prefs(context).getString("nonce", "")) || !"preparing".equals(prefs(context).getString("state", ""))) throw new IllegalStateException("install_cancelled");
                if (!prefs(context).edit().putInt("session", id).commit()) throw new IllegalStateException("install_state_failed");
            }
            try (PackageInstaller.Session session = installer(context).openSession(id)) {
                MessageDigest hash = MessageDigest.getInstance("SHA-256"); long written = 0;
                try (FileInputStream input = new FileInputStream(file); OutputStream output = session.openWrite("base.apk", 0, release.size)) {
                    byte[] buffer = new byte[32768]; int count;
                    while ((count = input.read(buffer)) != -1) { written += count; if (written > release.size) throw new IllegalStateException("native_update_verification_failed"); hash.update(buffer, 0, count); output.write(buffer, 0, count); }
                    session.fsync(output);
                }
                StringBuilder digest = new StringBuilder(); for (byte value : hash.digest()) digest.append(String.format(java.util.Locale.ROOT, "%02x", value & 255));
                if (written != release.size || !release.sha256.equals(digest.toString())) throw new IllegalStateException("native_update_verification_failed");
                Intent callback = new Intent(context, InstallResultReceiver.class).setAction(RESULT)
                    .setData(Uri.parse("blockscope-install://result/" + id + "/" + nonce));
                // The platform fills status extras; target 35+ requires this explicit mutable receiver token.
                PendingIntent result = PendingIntent.getBroadcast(context, id, callback, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
                synchronized (LOCK) {
                    if (!nonce.equals(prefs(context).getString("nonce", "")) || !"preparing".equals(prefs(context).getString("state", ""))) throw new IllegalStateException("install_cancelled");
                    if (LockAlerts.systemAllowed(context) != allowed) throw new IllegalStateException("install_permission_changed");
                    if (!prefs(context).edit().putString("state", "committed").commit()) throw new IllegalStateException("install_state_failed");
                    session.commit(result.getIntentSender());
                }
            }
        } catch (Exception error) {
            if (id >= 0) try { installer(context).abandonSession(id); } catch (RuntimeException ignored) { }
            synchronized (LOCK) {
                if (nonce.equals(prefs(context).getString("nonce", ""))) abandon(context, "install_permission_changed".equals(error.getMessage()) ? "permission_changed" : "failed");
            }
            changed(context); throw error;
        }
        changed(context);
    }
    static void reconcile(Context context) {
        if (Build.VERSION.SDK_INT < 34) return;
        synchronized (LOCK) {
            SharedPreferences p = prefs(context); String state = p.getString("state", "");
            if (state.isEmpty() || "installed".equals(state)) return;
            try {
                long actual = installedVersion(context);
                if (actual >= p.getInt("targetVersion", Integer.MAX_VALUE)) {
                    boolean after = LockAlerts.systemAllowed(context);
                    p.edit().putString("state", "installed").putLong("actualVersion", actual).putBoolean("afterAllowed", after)
                        .putString("afterSource", source(context)).putLong("finishedAt", System.currentTimeMillis()).remove("nonce").remove("confirmationFilter").commit();
                    context.getSystemService(NotificationManager.class).cancel("app-install", 1);
                } else if (active(state) && (System.currentTimeMillis() < p.getLong("startedAt", 0) || System.currentTimeMillis() - p.getLong("startedAt", 0) >= LIFETIME)) {
                    abandon(context, "expired");
                }
            } catch (Exception ignored) { }
        }
    }
    static boolean busy(Context context) { reconcile(context); return active(prefs(context).getString("state", "")); }
    private static void abandon(Context context, String state) {
        SharedPreferences p = prefs(context); int id = p.getInt("session", -1);
        p.edit().putString("state", state).remove("nonce").remove("confirmationFilter").commit();
        if (id >= 0) try { installer(context).abandonSession(id); } catch (RuntimeException ignored) { }
        context.getSystemService(NotificationManager.class).cancel("app-install", 1);
    }
    static void cancel(Context context) {
        synchronized (LOCK) {
            SharedPreferences p = prefs(context);
            p.edit().putLong("cancelRevision", p.getLong("cancelRevision", 0) + 1).commit();
            if (active(p.getString("state", ""))) abandon(context, "cancelled");
        }
        changed(context);
    }
    static boolean matches(Context context, Intent intent) {
        SharedPreferences p = prefs(context); int id = p.getInt("session", -1); String nonce = p.getString("nonce", "");
        return active(p.getString("state", "")) && id >= 0 && !nonce.isEmpty() && RESULT.equals(intent.getAction())
            && ("blockscope-install://result/" + id + "/" + nonce).equals(intent.getDataString())
            && id == intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
    }
    static Intent trustedConfirmation(Context context, Intent intent) {
        if (intent == null) return null;
        ResolveInfo resolved = context.getPackageManager().resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
        if (resolved == null || resolved.activityInfo == null || (resolved.activityInfo.applicationInfo.flags & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) == 0) return null;
        return new Intent(intent).setComponent(new ComponentName(resolved.activityInfo.packageName, resolved.activityInfo.name)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }
    static void result(Context context, Intent intent) {
        synchronized (LOCK) {
            if (intent == null || !matches(context, intent)) return;
            reconcile(context); SharedPreferences p = prefs(context);
            if (!active(p.getString("state", ""))) return;
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                if (LockAlerts.systemAllowed(context) != p.getBoolean("beforeAllowed", false)) { abandon(context, "permission_changed"); changed(context); return; }
                Intent next;
                try { next = trustedConfirmation(context, intent.getParcelableExtra(Intent.EXTRA_INTENT)); } catch (RuntimeException error) { next = null; }
                if (next == null) { abandon(context, "failed"); changed(context); return; }
                int id = p.getInt("session", -1);
                PendingIntent click = PendingIntent.getActivity(context, id, next, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                p.edit().putString("state", "confirmation").putString("confirmationFilter", next.cloneFilter().toUri(0)).commit();
                try { if (AlertNotifications.allowed(context)) {
                    NotificationManager manager = context.getSystemService(NotificationManager.class);
                    manager.createNotificationChannel(new NotificationChannel(CHANNEL, "업데이트 설치 확인", NotificationManager.IMPORTANCE_DEFAULT));
                    PendingIntent open = PendingIntent.getActivity(context, id, new Intent(context, MainActivity.class)
                        .setData(Uri.parse("blockscope-install://continue/" + id)).putExtra("openInstallConfirmation", true), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                    manager.notify("app-install", 1, new NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_notification)
                        .setContentTitle("블록스코프 업데이트 설치 확인").setContentText("설치를 계속하려면 눌러 주세요.")
                        .setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(true).build());
                } } catch (RuntimeException ignored) { /* Foreground confirmation remains available if notification posting fails. */ }
            } else if (status == PackageInstaller.STATUS_SUCCESS) {
                reconcile(context);
            } else {
                p.edit().putInt("platformStatus", status).commit();
                abandon(context, status == PackageInstaller.STATUS_FAILURE_ABORTED ? "cancelled" : "failed");
            }
        }
        changed(context);
    }
    static PendingIntent confirmation(Context context) {
        synchronized (LOCK) {
            reconcile(context); SharedPreferences p = prefs(context);
            if (!"confirmation".equals(p.getString("state", ""))) return null;
            if (LockAlerts.systemAllowed(context) != p.getBoolean("beforeAllowed", false)) { abandon(context, "permission_changed"); return null; }
            try {
                Intent identity = Intent.parseUri(p.getString("confirmationFilter", ""), 0);
                PendingIntent result = PendingIntent.getActivity(context, p.getInt("session", -1), identity, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
                if (result == null) abandon(context, "expired");
                return result;
            } catch (Exception ignored) { abandon(context, "failed"); return null; }
        }
    }
    static String status(Context context) {
        reconcile(context); SharedPreferences p = prefs(context);
        switch (p.getString("state", "")) {
            case "preparing": return "검증된 설치 파일을 준비하고 있습니다.";
            case "committed": return "휴대폰의 설치 확인을 기다리고 있습니다. 아직 설치되지 않았습니다.";
            case "confirmation": return "설치 확인창에서 설치를 승인해 주세요. 아직 설치되지 않았습니다.";
            case "installed": return p.getBoolean("beforeAllowed", false) && !p.getBoolean("afterAllowed", false)
                ? "업데이트 설치 완료 · 전체화면 권한이 해제되었습니다. 권한을 다시 허용해 주세요." : "업데이트 설치 완료 · 설치 전후 권한 상태를 확인했습니다.";
            case "permission_changed": return "준비 중 권한 상태가 바뀌어 설치를 중단했습니다. 다시 설치해 주세요.";
            case "cancelled": return "업데이트 설치가 취소됐습니다. 다시 설치할 수 있습니다.";
            case "expired": return "설치 확인 시간이 만료됐습니다. 다시 설치해 주세요.";
            case "failed": return "휴대폰에서 업데이트를 설치하지 못했습니다. 다시 시도해 주세요.";
            default: return "";
        }
    }
    static String diagnostics(Context context) {
        reconcile(context); SharedPreferences p = prefs(context);
        return "\n설치 경로: " + p.getString("method", "previous-version-or-external") + " / " + p.getString("state", "not-recorded")
            + "\n설치 버전: " + p.getLong("beforeVersion", 0) + " → " + p.getInt("targetVersion", 0) + " / 실제 " + p.getLong("actualVersion", 0)
            + "\n설치 전후 전체화면 권한: " + (p.contains("beforeAllowed") ? p.getBoolean("beforeAllowed", false) : "not-recorded") + " → " + (p.contains("afterAllowed") ? p.getBoolean("afterAllowed", false) : "not-recorded")
            + "\n설치 전 프로그램(설치/시작): " + p.getString("beforeSource", "not-recorded")
            + "\n설치 후 프로그램(설치/시작): " + p.getString("afterSource", source(context))
            + "\n설치 진단 시각: " + p.getLong("startedAt", 0) + " / " + p.getLong("finishedAt", 0) + " / 결과 " + p.getInt("platformStatus", 0);
    }
}
