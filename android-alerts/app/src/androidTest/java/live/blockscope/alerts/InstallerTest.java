package live.blockscope.alerts;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.os.Build;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class InstallerTest {
    private static final String ID = "e16f81c0-f3fb-45ef-9945-8db3248ef6c7";
    private static final String TOKEN = "synthetic-installer-device-no-server-access";
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    private SharedPreferences journal() { return context().getSharedPreferences("app-install", Context.MODE_PRIVATE); }
    private boolean installButton(android.view.accessibility.AccessibilityNodeInfo node) {
        if (node == null) return false;
        String owner = String.valueOf(node.getPackageName()), text = String.valueOf(node.getText()).trim();
        if ((owner.equals("com.google.android.packageinstaller") || owner.equals("com.android.packageinstaller")
            || owner.equals("com.google.android.permissioncontroller") || owner.equals("com.android.permissioncontroller"))
            && node.isEnabled() && (text.equalsIgnoreCase("Install") || text.equalsIgnoreCase("Update"))) return true;
        for (int i = 0; i < node.getChildCount(); i++) if (installButton(node.getChild(i))) return true;
        return false;
    }
    private void nativeConfirmationReady() {
        long deadline = android.os.SystemClock.elapsedRealtime() + 15000;
        while (android.os.SystemClock.elapsedRealtime() < deadline) {
            if (installButton(InstrumentationRegistry.getInstrumentation().getUiAutomation().getRootInActiveWindow())) return;
            android.os.SystemClock.sleep(100);
        }
        fail("The real system Install/Update control must be ready before ending the caller instrumentation");
    }
    @Test public void callbackIsPrivateAndRejectsMissingOrWrongIdentity() throws Exception {
        Assume.assumeTrue(Build.VERSION.SDK_INT >= 34);
        AppInstaller.cancel(context()); journal().edit().clear().commit();
        assertFalse(context().getPackageManager().getReceiverInfo(new android.content.ComponentName(context(), InstallResultReceiver.class), 0).exported);
        journal().edit().putString("state", "committed").putInt("session", 777).putString("nonce", "synthetic-nonce")
            .putLong("startedAt", System.currentTimeMillis()).putInt("targetVersion", 100000).commit();
        for (Intent forged : new Intent[]{new Intent(), new Intent(AppInstaller.RESULT).setData(android.net.Uri.parse("blockscope-install://result/777/wrong")),
            new Intent(AppInstaller.RESULT).setData(android.net.Uri.parse("blockscope-install://result/777/synthetic-nonce")).putExtra(PackageInstaller.EXTRA_SESSION_ID, 778)}) {
            assertFalse(AppInstaller.matches(context(), forged)); AppInstaller.result(context(), forged);
            assertEquals("committed", journal().getString("state", ""));
        }
        assertNull(AppInstaller.trustedConfirmation(context(), new Intent(context(), MainActivity.class)));
        assertFalse(AppInstaller.diagnostics(context()).contains("synthetic-nonce"));
        AppInstaller.cancel(context()); journal().edit().clear().commit();
    }
    @Test public void expiredPreparationIsNotInstallationAndCannotBlockRetryForever() {
        Assume.assumeTrue(Build.VERSION.SDK_INT >= 34);
        AppInstaller.cancel(context()); journal().edit().clear().putString("state", "preparing").putInt("targetVersion", 100000)
            .putLong("startedAt", System.currentTimeMillis() - AppInstaller.LIFETIME - 1).commit();
        assertFalse(AppInstaller.busy(context())); assertEquals("expired", journal().getString("state", ""));
        assertFalse(journal().contains("actualVersion")); journal().edit().clear().commit();
    }
    @Test public void changedGrantCancelsPendingConfirmationWithoutRegrant() {
        Assume.assumeTrue(Build.VERSION.SDK_INT >= 34);
        AppInstaller.cancel(context()); journal().edit().clear().putString("state", "confirmation").putInt("targetVersion", 100000)
            .putLong("startedAt", System.currentTimeMillis()).putBoolean("beforeAllowed", !LockAlerts.systemAllowed(context())).commit();
        boolean actual = LockAlerts.systemAllowed(context());
        assertNull(AppInstaller.confirmation(context())); assertEquals("permission_changed", journal().getString("state", ""));
        assertEquals(actual, LockAlerts.systemAllowed(context())); journal().edit().clear().commit();
    }
    @Test public void cancellationRejectsLatePlatformCallbacksAndDoesNotRevokeSystemAccess() {
        Assume.assumeTrue(Build.VERSION.SDK_INT >= 34);
        AppInstaller.cancel(context()); journal().edit().clear().putString("state", "preparing").putInt("session", 777)
            .putString("nonce", "cancelled-attempt").putInt("targetVersion", 100000).putLong("startedAt", System.currentTimeMillis()).commit();
        boolean allowed = LockAlerts.systemAllowed(context()); AppInstaller.cancel(context());
        Intent late = new Intent(AppInstaller.RESULT).setData(android.net.Uri.parse("blockscope-install://result/777/cancelled-attempt"))
            .putExtra(PackageInstaller.EXTRA_SESSION_ID, 777).putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_SUCCESS);
        AppInstaller.result(context(), late);
        assertEquals("cancelled", journal().getString("state", "")); assertFalse(journal().contains("nonce"));
        assertFalse(AppInstaller.busy(context())); assertEquals(allowed, LockAlerts.systemAllowed(context())); journal().edit().clear().commit();
    }
    @Test public void cancellationBeforeVerificationInvalidatesQueuedInstallation() throws Exception {
        Assume.assumeTrue(Build.VERSION.SDK_INT >= 34);
        AppInstaller.cancel(context()); journal().edit().clear().commit(); long revision = AppInstaller.cancellationRevision(context());
        AppInstaller.cancel(context());
        AppUpdates.Release release = new AppUpdates.Release(new JSONObject().put("packageName", BuildConfig.APPLICATION_ID)
            .put("versionCode", 100000).put("versionName", "99.0.0").put("size", 1024).put("sha256", "0".repeat(64)).put("certificateSha256", "0".repeat(64)));
        Exception failure = assertThrows(Exception.class, () -> AppInstaller.start(context(), new File(context().getCacheDir(), "absent.apk"), release, revision));
        assertEquals("install_cancelled", failure.getMessage()); assertFalse(AppInstaller.busy(context())); assertFalse(journal().contains("session")); journal().edit().clear().commit();
    }
    private AppUpdates.Release release(File file) throws Exception {
        android.content.pm.PackageInfo info = context().getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES);
        assertNotNull(info); byte[] digest = java.security.MessageDigest.getInstance("SHA-256").digest(info.signingInfo.getApkContentsSigners()[0].toByteArray());
        StringBuilder hex = new StringBuilder(); for (byte value : digest) hex.append(String.format(java.util.Locale.ROOT, "%02x", value & 255));
        return new AppUpdates.Release(new JSONObject().put("packageName", info.packageName).put("versionCode", info.getLongVersionCode()).put("versionName", info.versionName)
            .put("sha256", AppUpdates.digest(file)).put("size", file.length()).put("certificateSha256", hex.toString()));
    }
    @Test public void stageActualInstaller() throws Exception {
        Assume.assumeTrue("stage".equals(InstrumentationRegistry.getArguments().getString("installerStage")));
        Context context = context(); AlertPrefs prefs = new AlertPrefs(context); prefs.clear(); AppInstaller.cancel(context); journal().edit().clear().commit();
        boolean allowed = Boolean.parseBoolean(InstrumentationRegistry.getArguments().getString("expectedAllowed"));
        assertEquals("System settings must establish the requested user state before installation", allowed, LockAlerts.systemAllowed(context));
        assertTrue("Settings must grant installation access for the current fixture UID", context.getPackageManager().canRequestPackageInstalls());
        ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class);
        prefs.pair(new JSONObject().put("token", TOKEN).put("firebase", new JSONObject()));
        prefs.enabled("listings", true); prefs.enabled("chains", false); prefs.enabled("updates", false); prefs.largePopupEnabled(true); prefs.lockPopupEnabled(true);
        try (AlertStore store = new AlertStore(context)) { AlertStore.Row row = new AlertStore.Row(ID, "listing", "[테스트] 실제 설치 경로 데이터 보존 검사", System.currentTimeMillis()); store.save(row); assertTrue(store.claimPush(row)); }
        File file = new File(AppUpdates.directory(context), "installer-candidate.apk");
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("installer-candidate.apk"); FileOutputStream out = new FileOutputStream(file)) { byte[] buffer = new byte[32768]; int n; while ((n = input.read(buffer)) != -1) out.write(buffer, 0, n); }
        AppUpdates.Release release = release(file); AppUpdates.verify(context, file, release, BuildConfig.VERSION_CODE);
        context.getSharedPreferences("installer-test", Context.MODE_PRIVATE).edit().putBoolean("expectedAllowed", allowed).putInt("targetVersion", release.versionCode).commit();
        assertTrue(context.getSharedPreferences("native-alerts", Context.MODE_PRIVATE).edit().commit());
        if ("legacy".equals(InstrumentationRegistry.getArguments().getString("installerMethod"))) {
            activity.onActivity(a -> a.startActivity(AppInstaller.legacyIntent(context, file)));
        } else {
            File ready = AppUpdates.file(context, release); assertTrue(file.renameTo(ready));
            prefs.readyUpdate(release.json); prefs.updateChecked("ready", "", release.versionName);
            activity.onActivity(a -> {
                a.findViewById(R.id.nav_settings).performClick();
                android.view.View install = a.findViewById(android.R.id.content).findViewWithTag("update-install");
                assertNotNull(install); assertTrue(install.performClick());
            });
            long end = android.os.SystemClock.elapsedRealtime() + 10000;
            while (AppInstaller.confirmation(context) == null && android.os.SystemClock.elapsedRealtime() < end) android.os.SystemClock.sleep(50);
            assertEquals("confirmation", journal().getString("state", "")); assertEquals(allowed, journal().getBoolean("beforeAllowed", !allowed));
            Exception duplicate = assertThrows(Exception.class, () -> AppInstaller.start(context, ready, release, AppInstaller.cancellationRevision(context))); assertEquals("install_in_progress", duplicate.getMessage());
        }
        nativeConfirmationReady();
        System.out.println("INSTALLER_STAGE=awaiting_real_system_confirmation");
        // CI clicks the real system installer only after this instrumentation process exits.
    }
    @Test public void returnDirectlyToAlreadyHandedOffConfirmation() throws Exception {
        Assume.assumeTrue("return".equals(InstrumentationRegistry.getArguments().getString("installerStage")));
        // Model returning directly to the existing system installer after changing Settings.
        // Intentionally do not call the app's pre-handoff permission guard here.
        Intent identity = Intent.parseUri(journal().getString("confirmationFilter", ""), 0);
        android.app.PendingIntent existing = android.app.PendingIntent.getActivity(context(), journal().getInt("session", -1), identity,
            android.app.PendingIntent.FLAG_NO_CREATE | android.app.PendingIntent.FLAG_IMMUTABLE);
        assertNotNull(existing);
        ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class);
        activity.onActivity(a -> { try { existing.send(); } catch (Exception e) { throw new AssertionError(e); } });
        nativeConfirmationReady();
    }
    @Test public void verifyActualInstalledPackage() throws Exception {
        Assume.assumeTrue("verify".equals(InstrumentationRegistry.getArguments().getString("installerStage")));
        Context context = context(); AlertPrefs prefs = new AlertPrefs(context); AppInstaller.reconcile(context);
        assertEquals(100000L, context.getPackageManager().getPackageInfo(context.getPackageName(), 0).getLongVersionCode());
        assertEquals(TOKEN, prefs.token()); assertTrue(prefs.enabled("listings")); assertFalse(prefs.enabled("chains")); assertFalse(prefs.enabled("updates"));
        assertTrue(prefs.largePopupEnabled()); assertTrue(prefs.lockPopupEnabled());
        try (AlertStore store = new AlertStore(context)) { assertNotNull(store.find(ID)); assertFalse(store.claimPush(store.find(ID))); }
        boolean before = context.getSharedPreferences("installer-test", Context.MODE_PRIVATE).getBoolean("expectedAllowed", false);
        boolean after = Boolean.parseBoolean(InstrumentationRegistry.getArguments().getString("expectedAfter"));
        if (!"legacy".equals(InstrumentationRegistry.getArguments().getString("installerMethod"))) {
            assertEquals("installed", journal().getString("state", ""));
            assertEquals("Do not reset the user choice, including changes after handoff", after, LockAlerts.systemAllowed(context));
            assertEquals(before, journal().getBoolean("beforeAllowed", !before));
            assertEquals(after, journal().getBoolean("afterAllowed", !after));
            assertTrue(journal().getString("afterSource", "").startsWith(context.getPackageName() + " / "));
            assertFalse(AppInstaller.busy(context));
        }
        System.out.println("INSTALLER_COMPARISON=before:" + before + ",after:" + LockAlerts.systemAllowed(context));
        System.out.println("INSTALLER_PRESERVED=credential,preferences,history,dedup");
        System.out.println(AppInstaller.diagnostics(context));
    }
}
