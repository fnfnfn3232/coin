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
            AppInstaller.start(context, file, release);
            Exception duplicate = assertThrows(Exception.class, () -> AppInstaller.start(context, file, release)); assertEquals("install_in_progress", duplicate.getMessage());
            long end = android.os.SystemClock.elapsedRealtime() + 10000;
            while (AppInstaller.confirmation(context) == null && android.os.SystemClock.elapsedRealtime() < end) android.os.SystemClock.sleep(50);
            assertEquals("confirmation", journal().getString("state", "")); assertEquals(allowed, journal().getBoolean("beforeAllowed", !allowed));
            activity.onActivity(a -> { try { AppInstaller.confirmation(context).send(); } catch (Exception e) { throw new AssertionError(e); } });
        }
        System.out.println("INSTALLER_STAGE=awaiting_real_system_confirmation");
        // CI clicks the real system installer only after this instrumentation process exits.
    }
    @Test public void verifyActualInstalledPackage() throws Exception {
        Assume.assumeTrue("verify".equals(InstrumentationRegistry.getArguments().getString("installerStage")));
        Context context = context(); AlertPrefs prefs = new AlertPrefs(context); AppInstaller.reconcile(context);
        assertEquals(100000L, context.getPackageManager().getPackageInfo(context.getPackageName(), 0).getLongVersionCode());
        assertEquals(TOKEN, prefs.token()); assertTrue(prefs.enabled("listings")); assertFalse(prefs.enabled("chains")); assertFalse(prefs.enabled("updates"));
        assertTrue(prefs.largePopupEnabled()); assertTrue(prefs.lockPopupEnabled());
        try (AlertStore store = new AlertStore(context)) { assertNotNull(store.find(ID)); assertFalse(store.claimPush(store.find(ID))); }
        boolean before = context.getSharedPreferences("installer-test", Context.MODE_PRIVATE).getBoolean("expectedAllowed", false);
        if (!"legacy".equals(InstrumentationRegistry.getArguments().getString("installerMethod"))) {
            assertEquals("installed", journal().getString("state", ""));
            assertEquals("Preserve both allowed and denied user choices through the real installer", before, LockAlerts.systemAllowed(context));
            assertEquals(before, journal().getBoolean("afterAllowed", !before));
            assertTrue(journal().getString("afterSource", "").startsWith(context.getPackageName() + " / "));
            assertFalse(AppInstaller.busy(context));
        }
        System.out.println("INSTALLER_COMPARISON=before:" + before + ",after:" + LockAlerts.systemAllowed(context));
        System.out.println("INSTALLER_PRESERVED=credential,preferences,history,dedup");
        System.out.println(AppInstaller.diagnostics(context));
    }
}
