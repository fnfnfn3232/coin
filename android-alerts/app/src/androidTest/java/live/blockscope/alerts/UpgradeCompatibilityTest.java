package live.blockscope.alerts;

import android.content.Context;
import android.content.pm.PackageManager;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.Assume;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class UpgradeCompatibilityTest {
    private static final String ID = "d56d52f9-f535-40ad-9a54-b66ea24f4a68";
    private static final String DEVICE = "synthetic-upgrade-device-no-server-access";
    @Test public void seedPreviousVersion() throws Exception {
        Assume.assumeTrue("seed".equals(InstrumentationRegistry.getArguments().getString("upgradeStage")));
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("1.0.10", context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName);
        AlertPrefs prefs = new AlertPrefs(context); prefs.clear();
        prefs.pair(new JSONObject().put("token", DEVICE).put("firebase", new JSONObject()));
        prefs.enabled("listings", true); prefs.enabled("chains", false); prefs.enabled("updates", false); prefs.largePopupEnabled(true);
        prefs.lockPopupEnabled(true); prefs.enabled("preview", true);
        prefs.requestRegistration();
        try (AlertStore store = new AlertStore(context)) {
            AlertStore.Row row = new AlertStore.Row(ID, "listing", "[테스트] 업그레이드 보존 확인 · 실제 공지 아님", System.currentTimeMillis());
            assertTrue(store.save(row)); assertTrue(store.claimPush(row));
        }
        assertEquals(DEVICE, prefs.token());
        assertFalse("Seed chain subscription must be off", prefs.enabled("chains"));
        assertFalse("Seed automatic updates must be off", prefs.enabled("updates"));
        assertTrue(context.getSharedPreferences("native-alerts", Context.MODE_PRIVATE).edit().commit());
        System.out.println("UPGRADE_SEED_VERSION=1.0.10");
    }
    @Test public void verifyInstalledUpgrade() throws Exception {
        Assume.assumeTrue("verify".equals(InstrumentationRegistry.getArguments().getString("upgradeStage")));
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext(); AlertPrefs prefs = new AlertPrefs(context);
        assertEquals(BuildConfig.VERSION_NAME, context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName);
        assertEquals(DEVICE, prefs.token());
        assertTrue("Listing subscription preserved", prefs.enabled("listings"));
        assertFalse("Chain subscription preserved", prefs.enabled("chains"));
        assertFalse("Automatic update preference preserved", prefs.enabled("updates"));
        assertTrue("Overlay preference preserved", prefs.largePopupEnabled());
        assertTrue("Lock-screen preference preserved", prefs.lockPopupEnabled());
        assertTrue("Lock-screen content consent preserved", prefs.enabled("preview"));
        try (AlertStore store = new AlertStore(context)) {
            assertNotNull(store.find(ID)); assertFalse("Upgrade cannot replay an already claimed push", store.claimPush(store.find(ID)));
        }
        assertEquals("블록스코프", context.getPackageManager().getApplicationLabel(context.getApplicationInfo()).toString());
        assertNotNull(context.getPackageManager().getApplicationIcon(context.getPackageName()));
        assertTrue(prefs.registrationRequested() != prefs.registrationAck());
        assertEquals(0, context.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_ALLOW_BACKUP);
        System.out.println("UPGRADE_PRESERVED=credential,preferences,history,dedup,registration");
        System.out.println("UPGRADE_INSTALLED_VERSION=" + BuildConfig.VERSION_NAME);
    }
}
