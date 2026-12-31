package live.blockscope.alerts;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import androidx.appcompat.app.AlertDialog;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.matcher.ViewMatchers.withContentDescription;
import static androidx.test.espresso.matcher.ViewMatchers.withTagValue;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static org.hamcrest.Matchers.is;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class PopupPolicyTest {
    @Rule public GrantPermissionRule notifications = GrantPermissionRule.grant(Manifest.permission.POST_NOTIFICATIONS);
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    private void shell(String command) throws Exception {
        try (android.os.ParcelFileDescriptor descriptor = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
             java.io.InputStream input = new android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor)) {
            while (input.read(new byte[1024]) != -1) { }
        }
    }
    private void waitFor(BooleanSupplier condition) {
        long until = SystemClock.elapsedRealtime() + 8000;
        while (!condition.getAsBoolean() && SystemClock.elapsedRealtime() < until) SystemClock.sleep(50);
        AlertPrefs prefs = new AlertPrefs(context());
        assertTrue("Popup state must settle within a bounded wait; mode=" + prefs.popupMode() + ", auto=" + prefs.popupAutoClose()
            + ", showing=" + AlertOverlayService.isShowing() + ", held=" + AlertOverlayService.holds(prefs.popupId())
            + ", interactive=" + context().getSystemService(android.os.PowerManager.class).isInteractive()
            + ", locked=" + context().getSystemService(android.app.KeyguardManager.class).isKeyguardLocked(), condition.getAsBoolean());
    }
    @Before public void prepare() throws Exception {
        shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard");
        context().stopService(new Intent(context(), AlertOverlayService.class)); waitFor(() -> !AlertOverlayService.isShowing());
        new AlertPrefs(context()).clear();
        try (AlertStore store = new AlertStore(context())) { store.clear(); }
        AlertNotifications.channels(context());
    }
    @After public void clean() throws Exception {
        context().stopService(new Intent(context(), AlertOverlayService.class)); waitFor(() -> !AlertOverlayService.isShowing());
        new AlertPrefs(context()).clear();
        shell("appops set " + context().getPackageName() + " SYSTEM_ALERT_WINDOW default");
        shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard");
    }
    private AlertStore.Row row(String symbol) {
        AlertStore.Row row = new AlertStore.Row(UUID.randomUUID().toString(), "listing", "[테스트] 업비트 원화상장\n" + symbol + "/KRW | 바이낸스(USDT) | 시총 약 123억원", System.currentTimeMillis());
        try (AlertStore store = new AlertStore(context())) { assertTrue(store.save(row)); } return row;
    }
    private Intent main(AlertStore.Row row) { return new Intent(context(), MainActivity.class).putExtra("alertId", row.id); }
    @Test public void defaultsAndDraftCancellationDoNotChangeSavedPolicyOrPermissions() {
        AlertPrefs prefs = new AlertPrefs(context());
        assertEquals(PopupSession.CLOSE, prefs.popupMode()); assertTrue(prefs.popupAutoClose());
        assertFalse(PopupSession.held(prefs, "", System.currentTimeMillis()));
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<AlertDialog> dialog = new AtomicReference<>();
            activity.onActivity(screen -> {
                dialog.set(PopupOptionsDialog.show(screen, () -> { }));
                dialog.get().getWindow().getDecorView().findViewWithTag("popup-mode-2").performClick();
                dialog.get().getButton(AlertDialog.BUTTON_NEGATIVE).performClick();
            });
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
            assertEquals(PopupSession.CLOSE, prefs.popupMode()); assertTrue(prefs.popupAutoClose());
            activity.onActivity(screen -> {
                dialog.set(PopupOptionsDialog.show(screen, () -> { }));
                dialog.get().getWindow().getDecorView().findViewWithTag("popup-mode-2").performClick();
                dialog.get().getButton(AlertDialog.BUTTON_POSITIVE).performClick();
            });
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
            assertEquals(PopupSession.PIN, prefs.popupMode()); assertFalse(prefs.popupAutoClose());
            assertFalse("Saving a display policy must not grant overlay or lock-screen consent", prefs.largePopupEnabled());
            assertFalse(prefs.lockPopupEnabled());
            activity.recreate(); assertEquals(PopupSession.PIN, new AlertPrefs(context()).popupMode());
        }
    }
    @Test public void returnModeRestoresAcrossBackgroundAndRotationButExplicitCloseDoesNotReopen() {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.popupPolicy(PopupSession.RETURN, false);
        AlertStore.Row row = row("DIA");
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(main(row))) {
            onView(withTagValue(is("listing-pair-DIA"))).inRoot(isDialog()).check(matches(isDisplayed()));
            activity.moveToState(Lifecycle.State.CREATED); assertEquals(row.id, prefs.popupId());
            activity.moveToState(Lifecycle.State.RESUMED);
            onView(withTagValue(is("listing-pair-DIA"))).inRoot(isDialog()).check(matches(isDisplayed()));
            activity.recreate(); onView(withTagValue(is("listing-pair-DIA"))).inRoot(isDialog()).check(matches(isDisplayed()));
            onView(withContentDescription("큰 팝업 닫기")).inRoot(isDialog()).perform(click()); assertTrue(prefs.popupId().isEmpty());
            activity.recreate(); assertTrue(prefs.popupId().isEmpty());
        }
    }
    @Test public void closeModeClearsOnAppSwitchEvenWhenItsTimerIsDisabled() {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.popupPolicy(PopupSession.CLOSE, false);
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(main(row("GUN")))) {
            assertFalse(prefs.popupId().isEmpty()); activity.moveToState(Lifecycle.State.CREATED);
            assertTrue(prefs.popupId().isEmpty()); activity.moveToState(Lifecycle.State.RESUMED);
            assertTrue(prefs.popupId().isEmpty());
        }
    }
    @Test public void heldSessionDoesNotExtendAutomaticDeadlineAndClearRemovesIt() {
        AlertPrefs prefs = new AlertPrefs(context()); AlertStore.Row row = row("DIA");
        long until = PopupSession.remember(context(), row.id, System.currentTimeMillis() + 5000, 60000);
        assertEquals(until, PopupSession.remember(context(), row.id, System.currentTimeMillis() + 60000, 60000));
        PopupSession.apply(context(), PopupSession.RETURN, false); assertEquals(0, prefs.popupUntil());
        assertTrue(PopupSession.held(prefs, row.id, System.currentTimeMillis() + 86400000));
        PopupSession.clear(context()); assertFalse(PopupSession.held(prefs, row.id, System.currentTimeMillis()));
        prefs.popupPolicy(999, true); assertEquals(PopupSession.CLOSE, prefs.popupMode());
    }
    @Test public void manualOverlayOutlivesSourceExpiryButNeverStartsAnUnseenExpiredAlert() throws Exception {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.popupPolicy(PopupSession.PIN, false); prefs.largePopupEnabled(true);
        shell("appops set " + context().getPackageName() + " SYSTEM_ALERT_WINDOW allow");
        assertThrows("Only the system may emit the exported unlock action", SecurityException.class,
            () -> context().sendBroadcast(new Intent(Intent.ACTION_USER_PRESENT)));
        AlertStore.Row row = row("DIA"), expired = row("GUN");
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            assertFalse(AlertOverlayService.request(context(), expired.id, System.currentTimeMillis() - 1));
            assertFalse(AlertOverlayService.requestRetained(context(), expired.id));
            activity.onActivity(screen -> assertTrue(AlertOverlayService.request(screen, row.id, System.currentTimeMillis() + 2000)));
            waitFor(AlertOverlayService::isShowing); SystemClock.sleep(2300);
            assertTrue(AlertOverlayService.isShowing()); assertEquals(row.id, prefs.popupId());
            shell("input keyevent KEYCODE_SLEEP");
            waitFor(() -> !AlertOverlayService.isShowing() && !context().getSystemService(android.os.PowerManager.class).isInteractive());
            SystemClock.sleep(500); assertFalse(context().getSystemService(android.os.PowerManager.class).isInteractive());
            shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard");
            waitFor(AlertOverlayService::isShowing);
            context().startService(new Intent(context(), AlertOverlayService.class).setAction("close"));
            waitFor(() -> !AlertOverlayService.isShowing() && prefs.popupId().isEmpty());
            SystemClock.sleep(500);
            assertFalse("An explicit close must not reopen a retained popup", AlertOverlayService.isShowing());
            assertTrue("An explicit close must clear the retained session", prefs.popupId().isEmpty());
        }
    }
    @Test public void manualLockWindowSurvivesSourceExpiryAndAcceptsNewContentWithoutReposting() throws Exception {
        shell("appops set " + context().getPackageName() + " USE_FULL_SCREEN_INTENT allow");
        AlertPrefs prefs = new AlertPrefs(context()); prefs.popupPolicy(PopupSession.RETURN, false); prefs.lockPopupEnabled(true);
        AlertStore.Row first = row("DIA"), next = row("GUN");
        try (ActivityScenario<LockAlertActivity> activity = ActivityScenario.launch(LockAlerts.intent(context(), first.id, System.currentTimeMillis() + 2000))) {
            SystemClock.sleep(2300); activity.recreate();
            onView(withTagValue(is("listing-pair-DIA"))).check(matches(isDisplayed()));
            context().sendBroadcast(new Intent(BuildConfig.APPLICATION_ID + ".ALERT_RECEIVED").setPackage(context().getPackageName())
                .putExtra("alertId", next.id).putExtra("expiresAt", System.currentTimeMillis() + 60000));
            waitFor(() -> next.id.equals(prefs.popupId()));
            onView(withTagValue(is("listing-pair-GUN"))).check(matches(isDisplayed()));
            assertEquals("Changing a visible window is not another notification delivery", 0, prefs.lastNotificationAt());
            assertEquals(0, prefs.fullScreenAttemptAt());
            shell("input keyevent KEYCODE_SLEEP");
            waitFor(() -> !context().getSystemService(android.os.PowerManager.class).isInteractive());
            SystemClock.sleep(600); assertFalse(context().getSystemService(android.os.PowerManager.class).isInteractive());
            assertEquals(next.id, prefs.popupId());
            shell("input keyevent KEYCODE_WAKEUP");
            waitFor(() -> context().getSystemService(android.os.PowerManager.class).isInteractive());
            onView(withContentDescription("큰 팝업 닫기")).perform(click()); assertTrue(prefs.popupId().isEmpty());
            shell("wm dismiss-keyguard");
        }
    }
    @Test public void permissionRevocationBeforeServiceDispatchCannotLeaveAnUnpromotedForegroundStart() throws Exception {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.largePopupEnabled(true);
        shell("appops set " + context().getPackageName() + " SYSTEM_ALERT_WINDOW allow");
        AlertStore.Row row = row("DIA");
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            activity.onActivity(screen -> {
                assertTrue(AlertOverlayService.request(screen, row.id, System.currentTimeMillis() + 60000));
                prefs.largePopupEnabled(false);
            });
            InstrumentationRegistry.getInstrumentation().waitForIdleSync(); SystemClock.sleep(1000);
            waitFor(() -> !AlertOverlayService.isShowing() && !AlertOverlayService.holds(row.id));
            assertTrue(prefs.popupId().isEmpty());
        }
    }
    @Test public void displayedManualRecordSurvivesHistoryRetentionButExplicitClearStillDeletesIt() {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.popupPolicy(PopupSession.RETURN, false);
        AlertStore.Row kept = row("DIA"); PopupSession.remember(context(), kept.id, System.currentTimeMillis() + 60000, 60000);
        try (AlertStore store = new AlertStore(context())) {
            android.database.sqlite.SQLiteDatabase db = store.getWritableDatabase(); db.beginTransaction();
            try {
                for (int i = 0; i < 1001; i++) db.execSQL("INSERT INTO alerts(id,kind,body,at) VALUES(?, 'listing', '[테스트] 로컬 내역 보존 검사', ?)", new Object[]{UUID.randomUUID().toString(), kept.at + i + 1});
                db.setTransactionSuccessful();
            } finally { db.endTransaction(); }
            store.save(new AlertStore.Row(UUID.randomUUID().toString(), "listing", "[테스트] 정리 검사", kept.at + 2000));
            assertNotNull(store.find(kept.id)); store.clear(); assertNull(store.find(kept.id));
        }
        PopupSession.clear(context()); assertTrue(prefs.popupId().isEmpty());
    }
}
