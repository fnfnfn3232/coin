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
import org.junit.runner.RunWith;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.action.ViewActions.scrollTo;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withId;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class AppSmokeTest {
    private void screenshot(String name) throws Exception {
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        Bitmap bitmap = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        assertNotNull(bitmap); assertTrue(bitmap.getWidth() >= 320); assertTrue(bitmap.getHeight() >= 600);
        int changed = 0, first = bitmap.getPixel(0, 0);
        for (int x = 0; x < bitmap.getWidth(); x += 9) for (int y = 0; y < bitmap.getHeight(); y += 9) if (bitmap.getPixel(x, y) != first) changed++;
        assertTrue("Native screen must render actual content", changed > 100);
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        ContentValues values = new ContentValues(); values.put(MediaStore.Images.Media.DISPLAY_NAME, name + ".png");
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png"); values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/BlockscopeTests");
        Uri image = context.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values); assertNotNull(image);
        try (java.io.OutputStream file = context.getContentResolver().openOutputStream(image)) { assertNotNull(file); bitmap.compress(Bitmap.CompressFormat.PNG, 100, file); }
    }
    @Test public void allViewsRenderOfflineAndNotificationsDeduplicate() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        new AlertPrefs(context).clear(); context.deleteDatabase("alerts.db");
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            onView(withText("알림 내역")).check(matches(isDisplayed())); screenshot("alerts-empty");
            onView(withId(102)).perform(click()); onView(withText("서버 연결")).check(matches(isDisplayed())); screenshot("status-unpaired");
            onView(withId(103)).perform(click()); onView(withText("알림 설정")).check(matches(isDisplayed())); screenshot("settings");
            onView(withText("업데이트 확인")).perform(scrollTo()); screenshot("settings-updates");
            onView(withText("기기 연결")).perform(scrollTo(), click()); onView(withText("취소")).perform(click());
            String id = UUID.randomUUID().toString();
            try (AlertStore store = new AlertStore(context)) {
                AlertStore.Row row = new AlertStore.Row(id, "listing", "[테스트] GUN/KRW | 시총 약 100억원\n실제 상장 공지가 아닙니다.", System.currentTimeMillis());
                assertTrue(store.save(row)); assertFalse(store.save(row)); assertEquals(1, store.rows("").size());
                assertTrue("History synchronization cannot suppress the first push", store.claimPush(row));
                assertFalse("Only repeated pushes are suppressed", store.claimPush(row));
            }
            onView(withId(101)).perform(click()); onView(withText("1건")).check(matches(isDisplayed())); screenshot("alerts-record");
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
    @Test public void updaterChecksActualPackageSignerVersionAndPrivateFileScope() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File apk = new File(context.getApplicationInfo().sourceDir);
        android.content.pm.PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES);
        byte[] fingerprint = java.security.MessageDigest.getInstance("SHA-256").digest(info.signingInfo.getApkContentsSigners()[0].toByteArray());
        StringBuilder hex = new StringBuilder(); for (byte value : fingerprint) hex.append(String.format(java.util.Locale.ROOT, "%02x", value & 255));
        JSONObject metadata = new JSONObject().put("packageName", BuildConfig.APPLICATION_ID).put("versionCode", BuildConfig.VERSION_CODE).put("versionName", BuildConfig.VERSION_NAME)
            .put("sha256", AppUpdates.digest(apk)).put("certificateSha256", hex.toString()).put("size", apk.length());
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
}
