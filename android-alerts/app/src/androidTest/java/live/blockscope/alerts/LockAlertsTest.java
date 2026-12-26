package live.blockscope.alerts;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.ContentValues;
import android.graphics.Bitmap;
import android.os.SystemClock;
import android.provider.MediaStore;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class LockAlertsTest {
    @Rule public GrantPermissionRule notificationPermission = GrantPermissionRule.grant(Manifest.permission.POST_NOTIFICATIONS);
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    private void shell(String command) throws Exception {
        try (android.os.ParcelFileDescriptor result = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
             java.io.InputStream input = new android.os.ParcelFileDescriptor.AutoCloseInputStream(result)) {
            while (input.read(new byte[1024]) != -1) { }
        }
    }
    private void prepare() throws Exception {
        shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard"); shell("input keyevent KEYCODE_HOME");
        waitUntil(() -> context().getSystemService(android.os.PowerManager.class).isInteractive()
            && !context().getSystemService(KeyguardManager.class).isKeyguardLocked());
        shell("appops set " + context().getPackageName() + " USE_FULL_SCREEN_INTENT allow");
        new AlertPrefs(context()).clear(); AlertNotifications.channels(context());
    }
    private AlertStore.Row row() {
        AlertStore.Row row = new AlertStore.Row(UUID.randomUUID().toString(), "listing", "[테스트] 잠금화면 로컬 검사 · 실제 발송 없음\nDIA/KRW | 바이낸스(USDT) · 코인베이스(USD) | 시총 약 368억원\n디아(DIA) 표시 예시입니다.", System.currentTimeMillis());
        try (AlertStore store = new AlertStore(context())) { store.save(row); } return row;
    }
    private boolean windowShowing() {
        AtomicBoolean found = new AtomicBoolean();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            for (Activity activity : ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED))
                if (activity instanceof LockAlertActivity && !activity.isFinishing()) found.set(true);
        }); return found.get();
    }
    private boolean contentOnScreen() {
        android.view.accessibility.AccessibilityNodeInfo root = InstrumentationRegistry.getInstrumentation().getUiAutomation().getRootInActiveWindow();
        if (root == null) return false;
        try { return context().getPackageName().contentEquals(root.getPackageName() == null ? "" : root.getPackageName())
            && !root.findAccessibilityNodeInfosByText("시가총액").isEmpty(); }
        finally { root.recycle(); }
    }
    private void waitUntil(BooleanSupplier condition) {
        long until = SystemClock.elapsedRealtime() + 12000;
        while (!condition.getAsBoolean() && SystemClock.elapsedRealtime() < until) SystemClock.sleep(100);
        assertTrue("Expected screen/notification state within the bounded wait", condition.getAsBoolean());
    }
    private void closeWindow() {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            for (Activity activity : ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED))
                if (activity instanceof LockAlertActivity) activity.finish();
        });
    }
    private void screenshot(String name) throws Exception {
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        Bitmap image = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot(); assertNotNull(image);
        ContentValues values = new ContentValues(); values.put(MediaStore.Images.Media.DISPLAY_NAME, name + ".png");
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png"); values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/BlockscopeTests");
        android.net.Uri uri = context().getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values); assertNotNull(uri);
        try (java.io.OutputStream stream = context().getContentResolver().openOutputStream(uri)) { image.compress(Bitmap.CompressFormat.PNG, 100, stream); }
    }
    private void unlockSyntheticPin() throws Exception {
        shell("input keyevent KEYCODE_WAKEUP");
        waitUntil(() -> context().getSystemService(android.os.PowerManager.class).isInteractive());
        shell("wm dismiss-keyguard");
        long deadline = SystemClock.elapsedRealtime() + 12000, nextSwipe = SystemClock.elapsedRealtime() + 1500;
        while (!pinEntryShowing() && SystemClock.elapsedRealtime() < deadline) {
            if (SystemClock.elapsedRealtime() >= nextSwipe) {
                shell("input swipe 540 1800 540 400 300");
                nextSwipe = SystemClock.elapsedRealtime() + 2000;
            }
            SystemClock.sleep(100);
        }
        assertTrue("The synthetic PIN field must be visible before typing", pinEntryShowing());
        shell("input text 2468"); shell("input keyevent KEYCODE_ENTER");
        waitUntil(() -> !context().getSystemService(KeyguardManager.class).isDeviceLocked()
            && !context().getSystemService(KeyguardManager.class).isKeyguardLocked());
    }
    private boolean pinEntryShowing() {
        android.view.accessibility.AccessibilityNodeInfo root = InstrumentationRegistry.getInstrumentation().getUiAutomation().getRootInActiveWindow();
        if (root == null) return false;
        try { return !root.findAccessibilityNodeInfosByViewId("com.android.systemui:id/pinEntry").isEmpty(); }
        finally { root.recycle(); }
    }
    @Test public void optInIsRequiredAndInvalidOrExpiredIntentsCannotShow() throws Exception {
        prepare(); AlertPrefs prefs = new AlertPrefs(context()); AlertStore.Row row = row();
        assertFalse("An upgrade cannot silently expose lock-screen content", prefs.lockPopupEnabled());
        assertFalse(context().getPackageManager().getActivityInfo(new android.content.ComponentName(context(), LockAlertActivity.class), 0).exported);
        assertNull(LockAlerts.fullScreen(context(), row, System.currentTimeMillis() + 60000));
        assertEquals("posted", AlertNotifications.show(context(), row, System.currentTimeMillis() + 60000));
        waitUntil(() -> context().getSystemService(NotificationManager.class).getActiveNotifications().length > 0);
        assertFalse(windowShowing());
        prefs.lockPopupEnabled(true); assertTrue(LockAlerts.permitted(context(), "listing"));
        prefs.enabled("preview", false); assertFalse("Lock-screen privacy must also gate full-screen details", LockAlerts.permitted(context(), "listing"));
        prefs.enabled("preview", true);
        assertNull("Do not interrupt an already unlocked screen", LockAlerts.fullScreen(context(), row, System.currentTimeMillis() + 60000));
        assertNull(LockAlerts.fullScreen(context(), row, System.currentTimeMillis() - 1));
        try (ActivityScenario<LockAlertActivity> ignored = ActivityScenario.launch(LockAlerts.intent(context(), row.id, System.currentTimeMillis() - 1))) { assertFalse(windowShowing()); }
        try (ActivityScenario<LockAlertActivity> ignored = ActivityScenario.launch(LockAlerts.intent(context(), UUID.randomUUID().toString(), System.currentTimeMillis() + 60000))) { assertFalse(windowShowing()); }
        prefs.enabled("listings", false); assertFalse(LockAlerts.permitted(context(), "listing"));
        prefs.clear(); context().getSystemService(NotificationManager.class).cancel(row.id, 0);
    }
    @Test public void notificationWakesSecureLockedScreenWithoutUnlockingAndDismissesOnScreenOff() throws Exception {
        prepare(); AlertPrefs prefs = new AlertPrefs(context()); AlertStore.Row row = row();
        boolean pin = false;
        try {
            shell("locksettings set-pin 2468"); pin = true;
            prefs.pair(new org.json.JSONObject().put("token", "synthetic-lock-pipeline-session").put("firebase", new org.json.JSONObject()));
            prefs.lockPopupEnabled(true);
            assertTrue(LockAlerts.systemAllowed(context()));
            shell("input keyevent KEYCODE_SLEEP");
            KeyguardManager keyguard = context().getSystemService(KeyguardManager.class);
            waitUntil(() -> keyguard.isDeviceLocked() && !context().getSystemService(android.os.PowerManager.class).isInteractive());
            SystemClock.sleep(500);
            assertFalse(AlertOverlayService.permitted(context()));
            assertNotNull(LockAlerts.fullScreen(context(), row, System.currentTimeMillis() + 60000));
            assertTrue(AlertDelivery.accept(context(), row, System.currentTimeMillis() + 60000, true));
            waitUntil(() -> windowShowing() && context().getSystemService(android.os.PowerManager.class).isInteractive());
            waitUntil(this::contentOnScreen);
            assertTrue("System posting and a focused large window are separate diagnostics", prefs.fullScreenAttemptAt() > 0);
            assertTrue(prefs.fullScreenResult().contains("전체화면 요청 포함"));
            waitUntil(() -> prefs.lockWindowActivatedAt() > 0);
            assertTrue("The device must remain authenticated-lock protected", keyguard.isDeviceLocked());
            SystemClock.sleep(300);
            screenshot("lock-alert-screen-woken-still-pin-locked");
            shell("input keyevent KEYCODE_SLEEP"); waitUntil(() -> !windowShowing());
            assertTrue(keyguard.isDeviceLocked());
        } finally {
            closeWindow(); prefs.clear(); context().getSystemService(NotificationManager.class).cancel(row.id, 0);
            androidx.work.WorkManager.getInstance(context()).cancelUniqueWork("native-display-" + row.id).getResult().get(5, java.util.concurrent.TimeUnit.SECONDS);
            if (pin) {
                try { unlockSyntheticPin(); }
                catch (AssertionError error) { screenshot("synthetic-pin-cleanup-failure"); throw error; }
                finally {
                    shell("locksettings clear --old 2468");
                    shell("input keyevent KEYCODE_WAKEUP");
                    waitUntil(() -> context().getSystemService(android.os.PowerManager.class).isInteractive());
                    shell("wm dismiss-keyguard");
                    waitUntil(() -> !context().getSystemService(KeyguardManager.class).isKeyguardLocked());
                }
            }
            shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard");
        }
    }
    @Test public void displayedWindowExpiresAndRecreationCannotExtendItsLifetime() throws Exception {
        prepare(); AlertPrefs prefs = new AlertPrefs(context()); prefs.lockPopupEnabled(true); AlertStore.Row row = row();
        try (ActivityScenario<LockAlertActivity> activity = ActivityScenario.launch(LockAlerts.intent(context(), row.id, System.currentTimeMillis() + 6000))) {
            waitUntil(this::windowShowing); activity.recreate(); assertTrue(windowShowing());
            waitUntil(() -> !windowShowing());
        } finally { prefs.clear(); }
    }
}
