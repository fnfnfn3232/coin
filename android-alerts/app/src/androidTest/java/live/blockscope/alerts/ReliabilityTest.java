package live.blockscope.alerts;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import java.io.File;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.action.ViewActions.scrollTo;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.*;
import static org.hamcrest.Matchers.is;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class ReliabilityTest {
    @Rule public GrantPermissionRule notifications = GrantPermissionRule.grant(android.Manifest.permission.POST_NOTIFICATIONS);
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    private void shell(String command) throws Exception {
        try (android.os.ParcelFileDescriptor descriptor = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
             java.io.InputStream input = new android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor)) {
            byte[] buffer = new byte[1024]; while (input.read(buffer) != -1) { }
        }
    }
    @Test public void malformedExternalIntentDoesNotCrashOrEraseHistory() throws Exception {
        Context context = context(); new AlertPrefs(context).clear();
        String id = UUID.randomUUID().toString();
        try (AlertStore store = new AlertStore(context)) { store.save(new AlertStore.Row(id, "listing", "[테스트] 링크 오류 보존 확인", System.currentTimeMillis())); }
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            activity.onActivity(screen -> screen.onNewIntent(new android.content.Intent(screen.getIntent()) {
                @Override public boolean getBooleanExtra(String name, boolean fallback) { throw new android.os.BadParcelableException("synthetic malformed extra"); }
            }));
            onView(withText("알림 링크를 열지 못했습니다. 저장된 알림은 유지됩니다.")).check(matches(isDisplayed()));
            try (AlertStore store = new AlertStore(context)) { assertNotNull(store.find(id)); }
        }
    }

    @Test public void expiredAndBlockedNotificationsAreNotCountedAsPosted() throws Exception {
        Context context = context(); AlertPrefs prefs = new AlertPrefs(context); prefs.clear();
        String id = UUID.randomUUID().toString(), channel = "disabled-test-" + id;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        AlertStore.Row row = new AlertStore.Row(id, "listing", "[테스트] 로컬 알림 게시 검증 · 실제 상장 아님", System.currentTimeMillis());
        try {
            assertEquals("expired", AlertNotifications.show(context, row, System.currentTimeMillis() - 1));
            assertFalse(Arrays.stream(manager.getActiveNotifications()).anyMatch(item -> id.equals(item.getTag())));
            manager.createNotificationChannel(new NotificationChannel(channel, "Disabled test channel", NotificationManager.IMPORTANCE_NONE));
            assertTrue(AlertNotifications.channelBlocked(context, channel));
            assertEquals("posted", AlertNotifications.show(context, row, System.currentTimeMillis() + 60000));
            long deadline = android.os.SystemClock.elapsedRealtime() + 3000;
            boolean posted;
            do {
                posted = Arrays.stream(manager.getActiveNotifications()).anyMatch(item -> id.equals(item.getTag()));
                if (!posted) android.os.SystemClock.sleep(25);
            } while (!posted && android.os.SystemClock.elapsedRealtime() < deadline);
            assertTrue("Android must asynchronously publish the accepted notification", posted);
            prefs.notificationAttempt("posted"); long at = prefs.lastNotificationAt(); assertTrue(at > 0);
            prefs.notificationAttempt("expired"); assertEquals(at, prefs.lastNotificationAt());
            assertEquals(0, prefs.lastPushAt());
        } finally { manager.cancel(id, 0); manager.deleteNotificationChannel(channel); prefs.clear(); }
    }
    @Test public void oldSessionCannotAcknowledgeNewPairingOrClearNewerDownload() throws Exception {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.clear();
        try {
            prefs.pair(new JSONObject().put("token", "synthetic-session-one").put("firebase", new JSONObject()));
            long revision = prefs.requestRegistration();
            prefs.pair(new JSONObject().put("token", "synthetic-session-two").put("firebase", new JSONObject()));
            assertFalse(prefs.acknowledgeRegistration(revision, "synthetic-session-one"));
            assertNotEquals(revision, prefs.registrationAck());
            assertTrue(prefs.acknowledgeRegistration(revision, "synthetic-session-two"));
            prefs.readyUpdate(new JSONObject().put("sha256", "new-digest"));
            assertFalse(prefs.clearReadyUpdate("old-digest")); assertEquals("new-digest", prefs.readyUpdate().getString("sha256"));
            assertTrue(prefs.clearReadyUpdate("new-digest")); assertNull(prefs.readyUpdate());
            prefs.updateChecked("latest", "", BuildConfig.VERSION_NAME); long completed = prefs.updateCompletion();
            prefs.updateChecked("latest", "", BuildConfig.VERSION_NAME); assertTrue(prefs.updateCompletion() > completed);
        } finally { prefs.clear(); }
    }
    @Test public void activeAndOrderedUpdateRequestsWinOverLegacyClockTags() throws Exception {
        WorkManager manager = WorkManager.getInstance(context());
        OneTimeWorkRequest old = new OneTimeWorkRequest.Builder(UpdateWorker.class).addTag("update-request-9999999999999").setInitialDelay(1, TimeUnit.DAYS).build();
        OneTimeWorkRequest next = new OneTimeWorkRequest.Builder(UpdateWorker.class).addTag("update-order-v2-1").setInitialDelay(1, TimeUnit.DAYS).build();
        try {
            manager.enqueue(Arrays.asList(old, next)).getResult().get(5, TimeUnit.SECONDS);
            WorkInfo a = manager.getWorkInfoById(old.getId()).get(5, TimeUnit.SECONDS), b = manager.getWorkInfoById(next.getId()).get(5, TimeUnit.SECONDS);
            assertEquals(next.getId(), UpdateWorker.latest(Arrays.asList(a, b)).getId());
            manager.cancelWorkById(next.getId()).getResult().get(5, TimeUnit.SECONDS);
            b = manager.getWorkInfoById(next.getId()).get(5, TimeUnit.SECONDS);
            assertEquals(old.getId(), UpdateWorker.latest(Arrays.asList(b, a)).getId());
        } finally { manager.cancelWorkById(old.getId()); manager.cancelWorkById(next.getId()); }
    }
    @Test public void installVerificationDoesNotWaitBehindBlockedSynchronization() throws Exception {
        Context context = context(); AlertPrefs prefs = new AlertPrefs(context); prefs.clear();
        CountDownLatch blocked = new CountDownLatch(1), started = new CountDownLatch(1);
        shell("appops set " + context.getPackageName() + " REQUEST_INSTALL_PACKAGES allow");
        assertTrue(context.getPackageManager().canRequestPackageInstalls());
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            onView(withId(R.id.nav_settings)).perform(click());
            try {
                prefs.pair(new JSONObject().put("token", "synthetic-install-test-token").put("firebase", new JSONObject())); prefs.enabled("updates", false);
                File original = new File(context.getApplicationInfo().sourceDir);
                JSONObject metadata = new JSONObject().put("packageName", BuildConfig.APPLICATION_ID).put("versionCode", BuildConfig.VERSION_CODE + 1).put("versionName", "99.0.0")
                    .put("size", original.length()).put("sha256", AppUpdates.digest(original)).put("certificateSha256", "0000000000000000000000000000000000000000000000000000000000000000");
                AppUpdates.Release release = new AppUpdates.Release(metadata);
                java.nio.file.Files.copy(original.toPath(), AppUpdates.file(context, release).toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                prefs.readyUpdate(metadata); prefs.updateChecked("ready", "", "99.0.0");
                activity.onActivity(screen -> {
                    try {
                        java.lang.reflect.Field executor = MainActivity.class.getDeclaredField("network"); executor.setAccessible(true);
                        ((ExecutorService) executor.get(screen)).execute(() -> { started.countDown(); try { blocked.await(20, TimeUnit.SECONDS); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); } });
                        java.lang.reflect.Field busy = MainActivity.class.getDeclaredField("busy"); busy.setAccessible(true); busy.setBoolean(screen, true);
                    } catch (Exception error) { throw new AssertionError(error); }
                    screen.sendBroadcast(new android.content.Intent(UpdateWorker.ACTION).setPackage(context.getPackageName()));
                });
                assertTrue(started.await(3, TimeUnit.SECONDS));
                long until = android.os.SystemClock.elapsedRealtime() + 5000;
                while (android.os.SystemClock.elapsedRealtime() < until) {
                    java.util.concurrent.atomic.AtomicBoolean ready = new java.util.concurrent.atomic.AtomicBoolean();
                    activity.onActivity(screen -> ready.set(screen.getWindow().getDecorView().findViewWithTag("update-install") != null));
                    if (ready.get()) break; android.os.SystemClock.sleep(50);
                }
                long begin = android.os.SystemClock.elapsedRealtime();
                onView(withTagValue(is((Object) "update-install"))).perform(scrollTo(), click());
                while (prefs.readyUpdate() != null && android.os.SystemClock.elapsedRealtime() - begin < 5000) android.os.SystemClock.sleep(25);
                assertNull("Verification must finish while synchronization is still blocked", prefs.readyUpdate());
                assertEquals(1, blocked.getCount());
                System.out.println("INSTALL_VERIFY_WHILE_SYNC_BLOCKED_MS=" + (android.os.SystemClock.elapsedRealtime() - begin));
                onView(withText("설치 파일 검증에 실패했습니다. 업데이트를 다시 확인해 주세요.")).check(matches(isDisplayed()));
            } finally { blocked.countDown(); prefs.clear(); AppUpdates.clean(context, null); }
        } finally { blocked.countDown(); }
    }
}
