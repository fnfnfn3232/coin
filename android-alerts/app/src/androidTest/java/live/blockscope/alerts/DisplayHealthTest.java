package live.blockscope.alerts;

import android.Manifest;
import android.app.Activity;
import android.app.Instrumentation;
import android.app.NotificationManager;
import android.content.Context;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Bitmap;
import android.provider.MediaStore;
import android.provider.Settings;
import android.service.notification.StatusBarNotification;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.*;
import static org.hamcrest.Matchers.is;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class DisplayHealthTest {
    @Rule public GrantPermissionRule notifications = GrantPermissionRule.grant(Manifest.permission.POST_NOTIFICATIONS);
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    private AlertPrefs prefs() { return new AlertPrefs(context()); }
    private void shell(String command) throws Exception {
        try (android.os.ParcelFileDescriptor descriptor = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
             java.io.InputStream input = new android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor)) {
            while (input.read(new byte[1024]) != -1) { }
        }
    }
    @Before public void prepare() throws Exception {
        prefs().clear(); AlertNotifications.channels(context());
        shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard");
        shell("appops set " + context().getPackageName() + " USE_FULL_SCREEN_INTENT allow");
        context().getSystemService(NotificationManager.class).cancel(DisplayHealth.TAG, 0);
    }
    @After public void cleanup() throws Exception {
        prefs().clear(); DisplayHealth.check(context());
        WorkManager.getInstance(context()).cancelUniqueWork(DisplayHealthWorker.WORK).getResult().get(5, TimeUnit.SECONDS);
        shell("appops set " + context().getPackageName() + " USE_FULL_SCREEN_INTENT allow");
    }
    private StatusBarNotification warning() {
        return Arrays.stream(context().getSystemService(NotificationManager.class).getActiveNotifications())
            .filter(row -> DisplayHealth.TAG.equals(row.getTag())).findFirst().orElse(null);
    }
    private void waitForWarning(boolean expected) {
        long deadline = android.os.SystemClock.elapsedRealtime() + 4000;
        while ((warning() != null) != expected && android.os.SystemClock.elapsedRealtime() < deadline) android.os.SystemClock.sleep(50);
        assertEquals(expected, warning() != null);
    }
    private void pairSynthetic() throws Exception {
        prefs().pair(new JSONObject().put("token", "synthetic-local-display-health-only").put("firebase", new JSONObject()));
        prefs().lockPopupEnabled(true);
    }
    private void denyFullScreen() throws Exception {
        shell("appops set " + context().getPackageName() + " USE_FULL_SCREEN_INTENT deny");
        assertFalse(LockAlerts.systemAllowed(context()));
    }
    private void screenshot(String name) throws Exception {
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        Bitmap bitmap = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot(); assertNotNull(bitmap);
        ContentValues values = new ContentValues(); values.put(MediaStore.Images.Media.DISPLAY_NAME, name + ".png");
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png"); values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/BlockscopeTests");
        android.net.Uri uri = context().getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values); assertNotNull(uri);
        try (java.io.OutputStream stream = context().getContentResolver().openOutputStream(uri)) { assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)); }
        finally { bitmap.recycle(); }
    }
    @Test public void revokedGrantWarnsOnceAndRestorationClearsTheIncident() throws Exception {
        pairSynthetic(); denyFullScreen(); DisplayHealth.check(context()); waitForWarning(true);
        long posted = prefs().displayWarningAt(); assertTrue(posted > 0);
        assertEquals("fullscreen", prefs().displayHealthCode());
        assertEquals(DisplayHealth.CHANNEL, warning().getNotification().getChannelId());
        assertNull("A warning must not pretend it can use the revoked full-screen grant", warning().getNotification().fullScreenIntent);
        DisplayHealth.check(context()); assertEquals(posted, prefs().displayWarningAt());
        assertFalse(prefs().displayWarningDue(DisplayHealth.inspect(context()).key(), posted + 1000, DisplayHealth.REMINDER));
        assertTrue(prefs().displayWarningDue(DisplayHealth.inspect(context()).key(), posted + DisplayHealth.REMINDER, DisplayHealth.REMINDER));
        shell("appops set " + context().getPackageName() + " USE_FULL_SCREEN_INTENT allow");
        DisplayHealth.check(context()); waitForWarning(false); assertEquals(0, prefs().displayWarningAt());
        assertTrue(prefs().lockPopupEnabled()); assertTrue(prefs().enabled("preview"));
        denyFullScreen(); DisplayHealth.check(context()); waitForWarning(true);
        assertTrue("A new loss after restoration is not swallowed by the old throttle", prefs().displayWarningAt() > 0);
    }
    @Test public void inactiveSubscriptionsAndExplicitOptOutNeverGetSilentlyEnabled() throws Exception {
        pairSynthetic(); denyFullScreen(); prefs().lockPopupEnabled(false); DisplayHealth.check(context()); waitForWarning(false);
        assertFalse(prefs().lockPopupEnabled());
        prefs().lockPopupEnabled(true); prefs().enabled("listings", false); prefs().enabled("chains", false); prefs().enabled("wallets", false);
        DisplayHealth.check(context()); assertFalse(DisplayHealth.inspect(context()).blocked()); waitForWarning(false);
        assertFalse(prefs().enabled("listings")); assertFalse(prefs().enabled("chains"));
        prefs().enabled("chains", true); DisplayHealth.check(context()); waitForWarning(true);
        assertFalse(prefs().enabled("listings"));
    }
    @Test public void warningInspectionDoesNotDependOnCredentialDecryption() throws Exception {
        pairSynthetic(); denyFullScreen();
        assertTrue(context().getSharedPreferences("native-alerts", Context.MODE_PRIVATE).edit().putString("secret", "synthetic-unreadable-stored-pairing").commit());
        assertTrue(prefs().hasPairing()); assertTrue(prefs().token().isEmpty());
        DisplayHealth.check(context()); waitForWarning(true);
        assertEquals("posted", prefs().displayWarningResult());
        assertEquals("synthetic-unreadable-stored-pairing", context().getSharedPreferences("native-alerts", Context.MODE_PRIVATE).getString("secret", ""));
    }
    @Test public void privacyBlockingWarnsWithoutExposingAnyCoinOrChangingConsent() throws Exception {
        pairSynthetic(); prefs().enabled("preview", false); DisplayHealth.check(context()); waitForWarning(true);
        assertEquals("preview", DisplayHealth.inspect(context()).code); assertNull(DisplayHealth.inspect(context()).settings(context()));
        assertFalse(prefs().enabled("preview")); assertTrue(prefs().lockPopupEnabled());
        String text = warning().getNotification().extras.getCharSequence(android.app.Notification.EXTRA_BIG_TEXT).toString();
        assertFalse(text.contains("synthetic-local-display-health-only")); assertFalse(text.contains("DIA"));
        Intent target = DisplayHealth.open(context()); assertTrue(target.getBooleanExtra("openDisplayHealth", false));
        assertEquals(MainActivity.class.getName(), target.getComponent().getClassName());
    }
    @Test public void warningStaysVisibleAcrossViewsAndTheActionUsesTheRightSystemPage() throws Exception {
        prefs().lockPopupEnabled(true); denyFullScreen();
        AtomicReference<Intent> opened = new AtomicReference<>();
        Instrumentation.ActivityMonitor monitor = new Instrumentation.ActivityMonitor() {
            @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                opened.set(new Intent(intent)); return new Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null);
            }
        };
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            onView(withText("잠금화면 큰 알림 점검 필요")).check(matches(isDisplayed())); screenshot("display-health-prompt");
            InstrumentationRegistry.getInstrumentation().addMonitor(monitor);
            onView(withText("설정 확인")).perform(click());
            assertNotNull(opened.get()); assertEquals(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, opened.get().getAction());
            assertEquals("package:" + context().getPackageName(), opened.get().getDataString());
            for (int view : new int[]{R.id.nav_alerts, R.id.nav_status, R.id.nav_settings}) {
                onView(withId(view)).perform(click());
                onView(withTagValue(is((Object) "display-health-banner"))).check(matches(isDisplayed()));
                onView(withTagValue(is((Object) "display-health-action"))).check(matches(isDisplayed()));
            }
            screenshot("display-health-persistent-banner");
            activity.recreate(); onView(withTagValue(is((Object) "display-health-banner"))).check(matches(isDisplayed()));
            shell("appops set " + context().getPackageName() + " USE_FULL_SCREEN_INTENT allow");
            activity.recreate(); onView(withTagValue(is((Object) "display-health-banner"))).check(matches(withEffectiveVisibility(Visibility.GONE)));
            assertTrue(prefs().lockPopupEnabled()); assertTrue(prefs().token().isEmpty());
        } finally { InstrumentationRegistry.getInstrumentation().removeMonitor(monitor); }
    }
    @Test public void packageReplacementChecksEvenWhenNotPairedAndDoesNotStartNetworkRecovery() throws Exception {
        prefs().lockPopupEnabled(true); denyFullScreen();
        new AlertRestartReceiver().onReceive(context(), new Intent(Intent.ACTION_MY_PACKAGE_REPLACED));
        assertEquals("fullscreen", prefs().displayHealthCode()); assertTrue(prefs().displayHealthCheckedAt() > 0);
        assertTrue(prefs().token().isEmpty()); waitForWarning(false);
        prefs().displayWarningPosted("same", 1000);
        assertFalse(prefs().displayWarningDue("same", 1000, 5000));
        assertTrue(prefs().displayWarningDue("same", 6000, 5000));
        assertTrue("A backward clock must not suppress every future warning", prefs().displayWarningDue("same", 999, 5000));
        prefs().displayPromptShown("same", 1000); assertFalse(prefs().displayPromptDue("same", 1001));
        assertTrue(prefs().displayPromptDue("new-incident", 1001));
    }
    @Test public void localMaintenanceIsUniqueAndStopsWhenNoLongerNeeded() throws Exception {
        pairSynthetic(); WorkManager manager = WorkManager.getInstance(context());
        DisplayHealthWorker.schedule(context()); DisplayHealthWorker.schedule(context());
        java.util.List<WorkInfo> work = manager.getWorkInfosForUniqueWork(DisplayHealthWorker.WORK).get(5, TimeUnit.SECONDS);
        assertEquals(1, work.stream().filter(item -> !item.getState().isFinished()).count());
        prefs().lockPopupEnabled(false); DisplayHealthWorker.schedule(context());
        work = manager.getWorkInfosForUniqueWork(DisplayHealthWorker.WORK).get(5, TimeUnit.SECONDS);
        assertEquals(0, work.stream().filter(item -> !item.getState().isFinished()).count());
        assertFalse(prefs().lockPopupEnabled());
    }
}
