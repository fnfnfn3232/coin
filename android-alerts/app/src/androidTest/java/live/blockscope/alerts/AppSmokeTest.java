package live.blockscope.alerts;

import android.app.NotificationManager;
import android.content.Context;
import android.content.ContentValues;
import android.graphics.Bitmap;
import android.net.Uri;
import android.provider.MediaStore;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.util.UUID;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.Before;
import org.junit.Rule;
import org.junit.rules.TestWatcher;
import org.junit.runner.Description;
import org.junit.runner.RunWith;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.action.ViewActions.scrollTo;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withId;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static androidx.test.espresso.matcher.ViewMatchers.withTagValue;
import static androidx.test.espresso.matcher.ViewMatchers.withContentDescription;
import static org.hamcrest.Matchers.is;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class AppSmokeTest {
    @Before public void unlockTestDevice() throws Exception {
        shell("input keyevent KEYCODE_WAKEUP");
        shell("wm dismiss-keyguard");
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        long deadline = android.os.SystemClock.elapsedRealtime() + 5000;
        while ((!context.getSystemService(android.os.PowerManager.class).isInteractive()
            || context.getSystemService(android.app.KeyguardManager.class).isKeyguardLocked())
            && android.os.SystemClock.elapsedRealtime() < deadline) android.os.SystemClock.sleep(50);
        assertTrue(context.getSystemService(android.os.PowerManager.class).isInteractive());
        assertFalse(context.getSystemService(android.app.KeyguardManager.class).isKeyguardLocked());
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
    }
    @Rule public TestWatcher failureEvidence = new TestWatcher() {
        @Override protected void failed(Throwable error, Description test) {
            try { screenshot("failure-" + test.getMethodName(), false); }
            catch (Exception | AssertionError ignored) { }
        }
    };
    private void screenshot(String name) throws Exception {
        screenshot(name, true);
    }
    private void screenshot(String name, boolean verifyContent) throws Exception {
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        Bitmap bitmap = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        assertNotNull(bitmap); assertTrue(bitmap.getWidth() >= 320); assertTrue(bitmap.getHeight() >= 600);
        int changed = 0, first = bitmap.getPixel(0, 0);
        for (int x = 0; x < bitmap.getWidth(); x += 9) for (int y = 0; y < bitmap.getHeight(); y += 9) if (bitmap.getPixel(x, y) != first) changed++;
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        ContentValues values = new ContentValues(); values.put(MediaStore.Images.Media.DISPLAY_NAME, name + ".png");
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png"); values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/BlockscopeTests");
        Uri image = context.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values); assertNotNull(image);
        try (java.io.OutputStream file = context.getContentResolver().openOutputStream(image)) { assertNotNull(file); bitmap.compress(Bitmap.CompressFormat.PNG, 100, file); }
        finally { bitmap.recycle(); }
        if (verifyContent) assertTrue("Native screen must render actual content", changed > 100);
    }
    private void firstFrame(ActivityScenario<MainActivity> activity) throws Exception {
        java.util.concurrent.CountDownLatch frame = new java.util.concurrent.CountDownLatch(1);
        activity.onActivity(screen -> {
            android.view.View decor = screen.getWindow().getDecorView();
            if (android.os.Build.VERSION.SDK_INT >= 29) decor.getViewTreeObserver().registerFrameCommitCallback(() -> decor.postOnAnimation(() -> decor.postOnAnimation(frame::countDown)));
            else decor.postOnAnimation(() -> decor.postOnAnimation(frame::countDown));
            decor.postInvalidateOnAnimation();
        });
        assertTrue("The cold-start app window must commit a real frame before input or screenshots", frame.await(5, java.util.concurrent.TimeUnit.SECONDS));
        java.util.concurrent.atomic.AtomicBoolean focused = new java.util.concurrent.atomic.AtomicBoolean();
        long deadline = android.os.SystemClock.elapsedRealtime() + 5000;
        do {
            activity.onActivity(screen -> focused.set(screen.hasWindowFocus()));
            if (!focused.get()) android.os.SystemClock.sleep(50);
        } while (!focused.get() && android.os.SystemClock.elapsedRealtime() < deadline);
        assertTrue("The cold-start window must have input focus before tapping navigation", focused.get());
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
    }
    @Test public void allViewsRenderOfflineAndNotificationsDeduplicate() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        new AlertPrefs(context).clear(); context.deleteDatabase("alerts.db");
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            firstFrame(activity);
            onView(withText("알림 내역")).check(matches(isDisplayed())); screenshot("alerts-empty");
            onView(withId(R.id.nav_status)).perform(click()); onView(withText("서버 연결")).check(matches(isDisplayed())); screenshot("status-unpaired");
            onView(withId(R.id.nav_settings)).perform(click()); onView(withText("알림 설정")).check(matches(isDisplayed())); screenshot("settings");
            onView(withText("업데이트 확인")).perform(scrollTo()); screenshot("settings-updates");
            onView(withText("기기 연결")).perform(scrollTo(), click()); onView(withText("취소")).perform(click());
            String id = UUID.randomUUID().toString();
            try (AlertStore store = new AlertStore(context)) {
                AlertStore.Row row = new AlertStore.Row(id, "listing", "[테스트] GUN/KRW | 시총 약 100억원\n실제 상장 공지가 아닙니다.", System.currentTimeMillis());
                assertTrue(store.save(row)); assertFalse(store.save(row)); assertEquals(1, store.rows("").size());
                assertTrue("History synchronization cannot suppress the first push", store.claimPush(row));
                assertFalse("Only repeated pushes are suppressed", store.claimPush(row));
            }
            onView(withId(R.id.nav_alerts)).perform(click()); onView(withText("1건")).check(matches(isDisplayed())); screenshot("alerts-record");
            assertEquals(NotificationManager.IMPORTANCE_HIGH, context.getSystemService(NotificationManager.class).getNotificationChannel(AlertNotifications.LISTINGS).getImportance());
            assertEquals(NotificationManager.IMPORTANCE_HIGH, context.getSystemService(NotificationManager.class).getNotificationChannel(AlertNotifications.CHAINS).getImportance());
        }
    }
    @Test public void upgradeRetainsHistoryAndSeparatesPushClaims() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        context.deleteDatabase("alerts.db");
        String id = UUID.randomUUID().toString();
        try (android.database.sqlite.SQLiteDatabase db = context.openOrCreateDatabase("alerts.db", Context.MODE_PRIVATE, null)) {
            db.execSQL("CREATE TABLE alerts(id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)");
            db.execSQL("INSERT INTO alerts VALUES (?, 'listing', 'existing history', ?)", new Object[]{id, System.currentTimeMillis()});
            db.setVersion(1);
        }
        try (AlertStore store = new AlertStore(context)) {
            assertEquals(1, store.rows("").size());
            assertTrue(store.claimPush(store.find(id)));
        }
        try (AlertStore store = new AlertStore(context)) { assertFalse(store.claimPush(store.find(id))); }
    }
    @Test public void updateResultsAreVisibleBesideTheCheckButton() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext(); AlertPrefs prefs = new AlertPrefs(context); prefs.clear();
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            onView(withId(R.id.nav_settings)).perform(click());
            onView(withText("업데이트 확인")).perform(scrollTo());
            onView(withText("업데이트를 확인하려면 기기를 연결해 주세요.")).check(matches(isDisplayed()));
            try {
                prefs.pair(new JSONObject().put("token", "synthetic-update-ui-token").put("firebase", new JSONObject()));
                prefs.enabled("updates", false);
                prefs.updateChecked("latest", "", BuildConfig.VERSION_NAME);
                activity.onActivity(screen -> screen.sendBroadcast(new android.content.Intent(UpdateWorker.ACTION).setPackage(context.getPackageName())));
                waitForUpdateStatus(activity, "최신 버전입니다. (현재 " + BuildConfig.VERSION_NAME + ")");
                onView(withText("최신 버전입니다. (현재 " + BuildConfig.VERSION_NAME + ")")).perform(scrollTo()).check(matches(isDisplayed()));
                screenshot("updates-latest-result");
                prefs.updateChecked("error", "native_update_verification_failed", "1.0.7");
                activity.onActivity(screen -> screen.sendBroadcast(new android.content.Intent(UpdateWorker.ACTION).setPackage(context.getPackageName())));
                waitForUpdateStatus(activity, "설치 파일 검증에 실패했습니다. 다시 확인해 주세요.");
                onView(withText("설치 파일 검증에 실패했습니다. 다시 확인해 주세요.")).perform(scrollTo()).check(matches(isDisplayed()));
                screenshot("updates-error-result");
                onView(withText("업데이트 확인")).perform(scrollTo()).check(matches(isDisplayed()));
            } finally { prefs.clear(); }
        }
    }
    private void waitForUpdateStatus(ActivityScenario<MainActivity> activity, String expected) {
        java.util.concurrent.atomic.AtomicBoolean matched = new java.util.concurrent.atomic.AtomicBoolean();
        long until = android.os.SystemClock.elapsedRealtime() + 5000;
        while (!matched.get() && android.os.SystemClock.elapsedRealtime() < until) {
            activity.onActivity(screen -> {
                android.widget.TextView status = screen.getWindow().getDecorView().findViewWithTag("app-update-status");
                matched.set(status != null && expected.contentEquals(status.getText()));
            });
            if (!matched.get()) android.os.SystemClock.sleep(50);
        }
        assertTrue("Update completion must replace the pending status", matched.get());
    }
    @Test public void updaterChecksActualPackageSignerVersionAndPrivateFileScope() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File apk = new File(context.getApplicationInfo().sourceDir);
        JSONObject metadata = installedMetadata(context);
        AppUpdates.verify(context, apk, new AppUpdates.Release(metadata), BuildConfig.VERSION_CODE - 1);
        assertThrows(Exception.class, () -> AppUpdates.verify(context, apk, new AppUpdates.Release(metadata), BuildConfig.VERSION_CODE));
        JSONObject wrongHash = new JSONObject(metadata.toString()).put("sha256", "0".repeat(64));
        assertThrows(Exception.class, () -> AppUpdates.verify(context, apk, new AppUpdates.Release(wrongHash), BuildConfig.VERSION_CODE - 1));
        JSONObject wrongSigner = new JSONObject(metadata.toString()).put("certificateSha256", "0".repeat(64));
        assertThrows(Exception.class, () -> AppUpdates.verify(context, apk, new AppUpdates.Release(wrongSigner), BuildConfig.VERSION_CODE - 1));
        assertThrows(Exception.class, () -> new AppUpdates.Release(new JSONObject(metadata.toString()).put("packageName", "other.application")));
        assertThrows(Exception.class, () -> new AppUpdates.Release(new JSONObject(metadata.toString()).put("size", AppUpdates.MAX_BYTES + 1)));
        Uri allowed = androidx.core.content.FileProvider.getUriForFile(context, context.getPackageName() + ".updates", new File(AppUpdates.directory(context), "valid.apk"));
        assertEquals("content", allowed.getScheme());
        assertThrows(IllegalArgumentException.class, () -> androidx.core.content.FileProvider.getUriForFile(context, context.getPackageName() + ".updates", new File(context.getFilesDir(), "not-an-update")));
        assertFalse(context.getPackageManager().getProviderInfo(new android.content.ComponentName(context, androidx.core.content.FileProvider.class), 0).exported);
    }
    private JSONObject installedMetadata(Context context) throws Exception {
        File apk = new File(context.getApplicationInfo().sourceDir);
        android.content.pm.PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES);
        byte[] fingerprint = java.security.MessageDigest.getInstance("SHA-256").digest(info.signingInfo.getApkContentsSigners()[0].toByteArray());
        StringBuilder hex = new StringBuilder(); for (byte value : fingerprint) hex.append(String.format(java.util.Locale.ROOT, "%02x", value & 255));
        return new JSONObject().put("packageName", BuildConfig.APPLICATION_ID).put("versionCode", BuildConfig.VERSION_CODE).put("versionName", BuildConfig.VERSION_NAME)
            .put("sha256", AppUpdates.digest(apk)).put("certificateSha256", hex.toString()).put("size", apk.length());
    }
    @Test public void readyUpdateOffersExplicitPromptAndAnInlineInstallWithoutAutoInstalling() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext(); AlertPrefs prefs = new AlertPrefs(context); prefs.clear();
        JSONObject metadata = installedMetadata(context).put("versionCode", BuildConfig.VERSION_CODE + 1).put("versionName", "99.0.0");
        AppUpdates.Release release = new AppUpdates.Release(metadata); File cached = AppUpdates.file(context, release);
        java.nio.file.Files.copy(new File(context.getApplicationInfo().sourceDir).toPath(), cached.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            onView(withId(R.id.nav_settings)).perform(click());
            try {
                prefs.pair(new JSONObject().put("token", "synthetic-ready-update-token").put("firebase", new JSONObject())); prefs.enabled("updates", false);
                prefs.readyUpdate(metadata); prefs.updateChecked("ready", "", "99.0.0");
                activity.onActivity(screen -> screen.sendBroadcast(new android.content.Intent(UpdateWorker.ACTION).setPackage(context.getPackageName())));
                waitForUpdateStatus(activity, "99.0.0 다운로드 완료 · 아직 설치되지 않았습니다.");
                onView(withTagValue(is((Object) "update-install"))).perform(scrollTo()).check(matches(isDisplayed()));
                screenshot("update-inline-install");
                activity.onActivity(screen -> screen.onNewIntent(new android.content.Intent(screen.getIntent()).putExtra("openUpdate", true)));
                onView(withText("업데이트 설치")).inRoot(isDialog()).check(matches(isDisplayed()));
                onView(withText("나중에")).inRoot(isDialog()).check(matches(isDisplayed())); screenshot("update-ready-prompt");
                onView(withText("나중에")).inRoot(isDialog()).perform(click());
                onView(withTagValue(is((Object) "update-install"))).check(matches(isDisplayed()));
                assertThrows("UI metadata can never bypass actual APK verification", Exception.class, () -> AppUpdates.verify(context, cached, release, BuildConfig.VERSION_CODE));
            } finally { prefs.clear(); AppUpdates.clean(context, null); }
        }
    }
    @Test public void realAlertStyleIsDistinctAndReadableInBothThemes() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        for (int mode : new int[]{android.content.res.Configuration.UI_MODE_NIGHT_NO, android.content.res.Configuration.UI_MODE_NIGHT_YES}) {
            android.content.res.Configuration config = new android.content.res.Configuration(context.getResources().getConfiguration());
            config.uiMode = (config.uiMode & ~android.content.res.Configuration.UI_MODE_NIGHT_MASK) | mode;
            Context themed = context.createConfigurationContext(config);
            for (int[] colors : new int[][]{{R.color.live_ink, R.color.panel}, {R.color.live_band_ink, R.color.live_band}, {R.color.test_ink, R.color.test_band}, {R.color.halt_band_ink, R.color.halt_band}})
                assertTrue(androidx.core.graphics.ColorUtils.calculateContrast(androidx.core.content.ContextCompat.getColor(themed, colors[0]), androidx.core.content.ContextCompat.getColor(themed, colors[1])) >= 4.5);
        }
        String id = UUID.randomUUID().toString();
        String raw = "로컬 UI 검증용 가상 자료 · 실제 발송 없음\nDIA/KRW | 바이낸스(USDT) · 게이트아이오(USDT) · 코인베이스(USD) | 시총 약 368억원\n디아(DIA) 원화 상장 표시 예시";
        try (AlertStore store = new AlertStore(context)) { store.save(new AlertStore.Row(id, "listing", raw, System.currentTimeMillis())); }
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(new android.content.Intent(context, MainActivity.class).putExtra("alertId", id))) {
            onView(withTagValue(is((Object) "alert-mode-banner"))).inRoot(isDialog()).check(matches(withText("\u2726 실제 원화상장 알림 \u2726")));
            onView(withTagValue(is((Object) "listing-name-DIA"))).inRoot(isDialog()).check((view, error) -> {
                assertNull(error); android.widget.TextView text = (android.widget.TextView) view;
                assertTrue(text.getTextSize() / text.getResources().getDisplayMetrics().scaledDensity >= 33);
                assertEquals(androidx.core.content.ContextCompat.getColor(context, R.color.live_ink), text.getCurrentTextColor());
            });
            screenshot("real-alert-style-synthetic-preview");
            onView(withContentDescription("큰 팝업 닫기")).inRoot(isDialog()).perform(click());
        }
    }
    @Test public void securityBoundariesAndRegistrationRevisionsRemainIntact() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext(); AlertPrefs prefs = new AlertPrefs(context); prefs.clear();
        assertEquals("블록스코프", context.getString(R.string.app_name));
        assertNotNull(context.getPackageManager().getApplicationIcon(context.getPackageName()));
        assertEquals(0, context.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_ALLOW_BACKUP);
        assertFalse(android.security.NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted());
        for (Class<?> service : new Class<?>[]{AlertMessagingService.class, AlertOverlayService.class}) assertFalse(context.getPackageManager().getServiceInfo(new android.content.ComponentName(context, service), 0).exported);
        assertThrows(IllegalArgumentException.class, () -> new AlertApi(context).request("../arbitrary", null, false));
        long first = prefs.requestRegistration(), second = prefs.requestRegistration();
        assertTrue(second > first); prefs.registrationAck(first); assertNotEquals(prefs.registrationRequested(), prefs.registrationAck());
        prefs.registrationAck(second); assertEquals(prefs.registrationRequested(), prefs.registrationAck());
        try {
            prefs.pair(new JSONObject().put("token", "synthetic-private-device-token").put("firebase", new JSONObject()));
            assertFalse(context.getSharedPreferences("native-alerts", Context.MODE_PRIVATE).getString("secret", "").contains("synthetic-private-device-token"));
            assertNotEquals(prefs.registrationRequested(), prefs.registrationAck());
        } finally { prefs.clear(); }
    }
    @Test public void largeAlertRetainsFullTextAndEmphasizesImportantFields() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        new AlertPrefs(context).largePopupEnabled(false);
        String raw = "[테스트] 가상 예시 · 실제 상장이 아닙니다.\nDIA/KRW | 바이낸스(USDT) · 게이트아이오(USDT) · 코인베이스(USD) | 시총 약 368억원\n디아(DIA) 원화 상장 화면 예시\n" + "긴 원문도 생략하지 않습니다.\n".repeat(30) + "원문 마지막 문장까지 보존됨";
        String id = UUID.randomUUID().toString();
        try (AlertStore store = new AlertStore(context)) { store.save(new AlertStore.Row(id, "listing", raw, System.currentTimeMillis())); }
        android.content.Intent notification = new android.content.Intent(context, MainActivity.class).putExtra("alertId", id);
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(notification)) {
            onView(withTagValue(is((Object) "alert-kind-title"))).inRoot(isDialog()).check(matches(withText("[테스트] 업비트 원화상장 공지")));
            onView(withTagValue(is((Object) "listing-name-DIA"))).inRoot(isDialog()).check((view, error) -> {
                assertNull(error); android.widget.TextView text = (android.widget.TextView) view;
                assertTrue(text.getTypeface().isBold()); assertTrue(text.getTextSize() / text.getResources().getDisplayMetrics().scaledDensity >= 29);
            });
            onView(withTagValue(is((Object) "listing-cap-DIA"))).inRoot(isDialog()).check((view, error) -> { assertNull(error); android.widget.TextView text = (android.widget.TextView) view; assertTrue(text.getTypeface().isBold()); assertTrue(text.getTextSize() / text.getResources().getDisplayMetrics().scaledDensity >= 25); });
            onView(withTagValue(is((Object) "listing-exchanges-DIA"))).inRoot(isDialog()).check((view, error) -> { assertNull(error); android.widget.TextView text = (android.widget.TextView) view; assertTrue(text.getTypeface().isBold()); assertTrue(text.getTextSize() / text.getResources().getDisplayMetrics().scaledDensity >= 21); });
            onView(withTagValue(is((Object) "alert-full-text"))).inRoot(isDialog()).check((view, error) -> { assertNull(error); android.widget.TextView text = (android.widget.TextView) view; assertEquals(raw, text.getText().toString()); assertNull(text.getEllipsize()); assertTrue(text.getMaxLines() > 1000); });
            screenshot("large-alert-detail");
            onView(withContentDescription("큰 팝업 닫기")).inRoot(isDialog()).perform(click());
            activity.onActivity(screen -> screen.onNewIntent(new android.content.Intent(screen, MainActivity.class).putExtra("alertId", id)));
            onView(withTagValue(is((Object) "listing-name-DIA"))).inRoot(isDialog()).check(matches(isDisplayed()));
            onView(withContentDescription("큰 팝업 닫기")).inRoot(isDialog()).perform(click());
        }
    }
    private void shell(String command) throws Exception {
        try (android.os.ParcelFileDescriptor result = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
             java.io.InputStream input = new android.os.ParcelFileDescriptor.AutoCloseInputStream(result)) {
            byte[] buffer = new byte[1024]; while (input.read(buffer) != -1) { }
        }
    }
    private void waitForOverlay(boolean expected) {
        long until = android.os.SystemClock.elapsedRealtime() + 5000;
        while (AlertOverlayService.isShowing() != expected && android.os.SystemClock.elapsedRealtime() < until) android.os.SystemClock.sleep(50);
        assertEquals(expected, AlertOverlayService.isShowing());
    }
    @Test public void optionalOverlayShowsOverLauncherAndAlwaysStops() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext(); AlertPrefs prefs = new AlertPrefs(context);
        String id = UUID.randomUUID().toString();
        try (AlertStore store = new AlertStore(context)) { store.save(new AlertStore.Row(id, "listing", "[테스트] 가상 화면 예시\nDIA/KRW | 바이낸스(USDT) · 게이트아이오(USDT) · 코인베이스(USD) | 시총 약 368억원\n디아(DIA) 원화 상장 예시\n실제 공지가 아닙니다.", System.currentTimeMillis())); }
        prefs.largePopupEnabled(false); assertFalse(AlertOverlayService.request(context, id, System.currentTimeMillis() + 600000));
        shell("appops set " + context.getPackageName() + " SYSTEM_ALERT_WINDOW allow");
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            prefs.largePopupEnabled(true);
            assertTrue(android.provider.Settings.canDrawOverlays(context));
            activity.onActivity(screen -> assertTrue(AlertOverlayService.request(screen, id, System.currentTimeMillis() + 600000)));
            waitForOverlay(true);
            shell("input keyevent KEYCODE_HOME");
            android.os.SystemClock.sleep(1500); screenshot("large-alert-overlay-home");
            assertTrue(AlertOverlayService.isShowing());
            shell("input keyevent KEYCODE_SLEEP"); waitForOverlay(false);
            shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard");
            assertFalse(AlertOverlayService.request(context, id, System.currentTimeMillis() - 1));
            assertFalse(context.getPackageManager().getServiceInfo(new android.content.ComponentName(context, AlertOverlayService.class), 0).exported);
        } finally {
            prefs.largePopupEnabled(false); context.stopService(new android.content.Intent(context, AlertOverlayService.class));
            shell("appops set " + context.getPackageName() + " SYSTEM_ALERT_WINDOW default");
        }
    }
}
