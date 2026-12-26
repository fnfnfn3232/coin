package live.blockscope.alerts;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import java.util.concurrent.TimeUnit;

final class DisplayHealth {
    static final String CHANNEL = "display-health-v1", TAG = "display-health", ACTION = BuildConfig.APPLICATION_ID + ".DISPLAY_HEALTH";
    static final long REMINDER = TimeUnit.HOURS.toMillis(12);
    static final class Issue {
        final String code, message;
        Issue(String code, String message) { this.code = code; this.message = message; }
        boolean blocked() { return !code.isEmpty(); }
        String key() { return BuildConfig.VERSION_CODE + ":" + code; }
        String button() { return "fullscreen".equals(code) ? "전체화면 알림 권한 확인" : "알림 표시 설정 확인"; }
        Intent settings(Context context) {
            if ("fullscreen".equals(code)) return new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + context.getPackageName()));
            if ("notifications".equals(code)) return new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
            if ("listing_channel".equals(code) || "chain_channel".equals(code)) return new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                .putExtra(Settings.EXTRA_CHANNEL_ID, "listing_channel".equals(code) ? AlertNotifications.LISTINGS : AlertNotifications.CHAINS);
            return null;
        }
    }
    static Issue inspect(Context context) {
        AlertPrefs prefs = new AlertPrefs(context);
        if (!prefs.lockPopupEnabled() || !prefs.enabled("listings") && !prefs.enabled("chains")) return new Issue("", "");
        if (!LockAlerts.systemAllowed(context)) return new Issue("fullscreen", "전체화면 알림 권한 꺼짐 · 화면이 꺼져 있을 때 큰 알림을 요청할 수 없습니다.");
        if (!AlertNotifications.allowed(context)) return new Issue("notifications", "휴대폰 알림 차단 · 소리·진동·큰 알림을 게시할 수 없습니다.");
        if (!prefs.enabled("preview")) return new Issue("preview", "잠금화면 내용 표시 꺼짐 · 큰 알림 내용이 표시되지 않습니다.");
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (String kind : new String[]{"listing", "chain"}) {
            if (!prefs.enabled("listing".equals(kind) ? "listings" : "chains")) continue;
            NotificationChannel channel = manager.getNotificationChannel("listing".equals(kind) ? AlertNotifications.LISTINGS : AlertNotifications.CHAINS);
            if (channel == null || channel.getImportance() < NotificationManager.IMPORTANCE_HIGH)
                return new Issue(kind + "_channel", ("listing".equals(kind) ? "원화상장" : "체인") + " 알림 채널 중요도 확인 필요 · 큰 알림이 차단될 수 있습니다.");
        }
        return new Issue("", "");
    }
    static Intent open(Context context) {
        return new Intent(context, MainActivity.class).setData(Uri.parse("blockscope-display-health://settings"))
            .putExtra("openDisplayHealth", true).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }
    static synchronized void check(Context context) {
        try {
            AlertPrefs prefs = new AlertPrefs(context); Issue issue = inspect(context);
            boolean changed = !issue.code.equals(prefs.displayHealthCode());
            prefs.displayHealthChecked(issue.code);
            if (changed) context.sendBroadcast(new Intent(ACTION).setPackage(context.getPackageName()));
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (!issue.blocked() || prefs.token().isEmpty()) { manager.cancel(TAG, 0); return; }
            if (!AlertNotifications.allowed(context)) { manager.cancel(TAG, 0); return; }
            long now = System.currentTimeMillis();
            if (!prefs.displayWarningDue(issue.key(), now, REMINDER)) return;
            NotificationChannel channel = new NotificationChannel(CHANNEL, "알림 표시 상태 경고", NotificationManager.IMPORTANCE_HIGH);
            channel.enableVibration(true); channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC); manager.createNotificationChannel(channel);
            if (manager.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) return;
            PendingIntent click = PendingIntent.getActivity(context, 0, open(context), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            manager.notify(TAG, 0, new NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_notification)
                .setContentTitle("블록스코프 큰 알림 표시 확인 필요").setContentText(issue.message)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(issue.message + "\n알림을 눌러 설정을 확인해 주세요."))
                .setContentIntent(click).addAction(android.R.drawable.ic_menu_preferences, "설정 확인", click)
                .setPriority(NotificationCompat.PRIORITY_HIGH).setCategory(NotificationCompat.CATEGORY_ERROR)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).setOngoing(true).setOnlyAlertOnce(false).build());
            prefs.displayWarningPosted(issue.key(), now);
        } catch (RuntimeException ignored) { /* A health warning must never interrupt coin delivery. */ }
    }
    private DisplayHealth() { }
}
