package live.blockscope.alerts;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.graphics.Bitmap;
import android.content.ContentValues;
import android.provider.MediaStore;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.*;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class HistoryRetentionTest {
    private final String suffix = java.util.UUID.randomUUID().toString().substring(8);
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    private AlertStore.Row row(int number, long at) {
        return new AlertStore.Row(String.format(java.util.Locale.ROOT, "%08x", number) + suffix,
            number % 2 == 0 ? "listing" : "chain", "[테스트] 최근 내역 정리 " + number, at);
    }
    @Before public void prepare() {
        new AlertPrefs(context()).clear();
        try (AlertStore store = new AlertStore(context())) { store.clear(); }
    }
    @After public void cleanup() { prepare(); }
    @Test public void separateNoticeDelayFromPushDelay() {
        AlertStore.Row early = new AlertStore.Row("a", "listing", "notice", 1000, 5999, 1100);
        assertFalse(early.slowNotice());
        AlertStore.Row server = new AlertStore.Row("a", "listing", "notice", 1000, 6000, 5900);
        assertTrue(server.timing().contains("지연 감지"));
        assertFalse(server.slowPush());
        assertTrue(new AlertStore.Row("a", "wallet", "notice", 1000, 6100, 1100).slowPush());
        assertFalse(new AlertStore.Row("a", "listing", "notice", 1000, 6100, 6200).slowNotice());
        assertFalse(new AlertStore.Row("a", "listing", "[테스트]", 1000, 6100, 1100).slowNotice());
        assertFalse(new AlertStore.Row("a", "chain", "notice", 1000, 6100, 1100).slowNotice());
    }
    @Test public void syncAndRepeatedDeliveryKeepFirstPushTiming() {
        long now = System.currentTimeMillis();
        AlertStore.Row item = row(2, now);
        try (AlertStore store = new AlertStore(context())) {
            assertTrue(store.save(item));
            assertEquals(0L, store.find(item.id).receivedAt);
            assertFalse(store.save(new AlertStore.Row(item.id, item.kind, item.text, now, now + 1650, now + 1280)));
            assertFalse(store.save(new AlertStore.Row(item.id, item.kind, item.text, now, now + 4000, now + 3000)));
            assertFalse(store.save(item));
            assertEquals(now + 1650, store.find(item.id).receivedAt);
            assertTrue(store.rows("").get(0).timing().contains("1.65초"));
            assertTrue(store.find(item.id).timing().contains("0.37초"));
        }
    }
    private int count(AlertStore store, String table) {
        try (Cursor c = store.getReadableDatabase().rawQuery("SELECT COUNT(*) FROM " + table, null)) { assertTrue(c.moveToFirst()); return c.getInt(0); }
    }
    @Test public void historyAndCategoryFiltersUseTheSameLatestThirtyWithStableTies() {
        long at = System.currentTimeMillis();
        try (AlertStore store = new AlertStore(context())) {
            for (int i = 0; i < 120; i++) assertTrue(store.save(row(i, at)));
            List<AlertStore.Row> all = store.rows("");
            assertEquals(30, all.size()); assertEquals(row(119, at).id, all.get(0).id); assertEquals(row(90, at).id, all.get(29).id);
            assertEquals(15, store.rows("listing").size()); assertEquals(15, store.rows("chain").size());
            assertEquals(30, count(store, "alerts"));
            for (AlertStore.Row filtered : store.rows("listing")) assertTrue(all.stream().anyMatch(item -> item.id.equals(filtered.id)));
        }
    }
    @Test public void pruningHistoryDoesNotEraseDeduplicationOrReplayOldDeliveries() {
        long now = System.currentTimeMillis(); AlertStore.Row old = row(1, now - 100000);
        try (AlertStore store = new AlertStore(context())) {
            assertTrue(store.claimPush(old));
            for (int i = 2; i < 100; i++) store.save(row(i, now + i));
            assertNull(store.find(old.id));
            assertFalse(store.stage(old, now + 60000, "synthetic-retention-session"));
            assertNull(store.beginDelivery(old.id, now)); assertEquals(30, store.rows("").size());
            assertFalse(store.claimPush(old));
        }
    }
    @Test public void pendingPayloadAndHeldPopupSurviveOutsideVisibleHistoryUntilSafeToPrune() {
        long now = System.currentTimeMillis(); AlertStore.Row pending = row(1, now - 100000), held = row(2, now - 90000);
        AlertPrefs prefs = new AlertPrefs(context()); prefs.rememberPopup(held.id, 0);
        try (AlertStore store = new AlertStore(context())) {
            assertTrue(store.stage(pending, now + 60000, "synthetic-retention-session")); store.save(held);
            for (int i = 3; i < 100; i++) store.save(row(i, now + i));
            assertEquals(30, store.rows("").size()); assertEquals(32, count(store, "alerts"));
            assertNotNull(store.find(pending.id)); assertNotNull(store.find(held.id));
            AlertStore.Delivery delivery = store.beginDelivery(pending.id, now); assertNotNull(delivery);
            assertFalse(store.finishDelivery(delivery, "posted"));
            store.prune(); assertNotNull("A fresh notification's click/full-screen intent still needs its body", store.find(pending.id));
            store.getWritableDatabase().execSQL("UPDATE push_claims SET expires_at = ? WHERE id = ?", new Object[]{now - 1, pending.id});
            store.prune(); assertNull(store.find(pending.id)); assertNotNull(store.find(held.id));
            prefs.forgetPopup(held.id); store.prune(); assertNull(store.find(held.id)); assertEquals(30, count(store, "alerts"));
        }
    }
    @Test public void expiredPendingPayloadAndExpiredPopupAreNotRetainedIndefinitely() {
        long now = System.currentTimeMillis(); AlertStore.Row old = row(1, now - 100000), popup = row(2, now - 90000);
        try (AlertStore store = new AlertStore(context())) {
            store.stage(old, now + 60000, "synthetic-retention-session"); store.save(popup);
            new AlertPrefs(context()).rememberPopup(popup.id, now - 1);
            store.getWritableDatabase().execSQL("UPDATE push_claims SET expires_at = ? WHERE id = ?", new Object[]{now - 1, old.id});
            for (int i = 3; i < 100; i++) store.save(row(i, now + i));
            store.prune(); assertNull(store.find(old.id)); assertNull(store.find(popup.id)); assertEquals(30, count(store, "alerts"));
        }
    }
    @Test public void lastAttemptInFlightKeepsItsPayloadUntilTheLeaseIsReleased() {
        long now = System.currentTimeMillis(); AlertStore.Row old = row(1, now - 100000);
        try (AlertStore store = new AlertStore(context())) {
            store.stage(old, now + 60000, "synthetic-retention-session");
            for (int i = 0; i < 2; i++) assertTrue(store.finishDelivery(store.beginDelivery(old.id, now), "failed"));
            AlertStore.Delivery last = store.beginDelivery(old.id, now); assertNotNull(last);
            for (int i = 2; i < 100; i++) store.save(row(i, now + i));
            assertNotNull(store.find(old.id));
            assertFalse(store.finishDelivery(last, "failed"));
            store.getWritableDatabase().execSQL("UPDATE push_claims SET expires_at = ? WHERE id = ?", new Object[]{now - 1, old.id});
            store.prune(); assertNull(store.find(old.id));
        }
    }
    @Test public void concurrentStoresKeepOnlyThirtyWithoutLosingPendingDelivery() throws Exception {
        long now = System.currentTimeMillis(); AlertStore.Row pending = row(1, now - 100000);
        try (AlertStore store = new AlertStore(context())) { store.stage(pending, now + 60000, "synthetic-retention-session"); }
        java.util.concurrent.ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            java.util.List<java.util.concurrent.Callable<Void>> jobs = new java.util.ArrayList<>();
            for (int start : new int[]{2, 52}) jobs.add(() -> { try (AlertStore store = new AlertStore(context())) { for (int i = start; i < start + 50; i++) store.save(row(i, now + i)); } return null; });
            for (java.util.concurrent.Future<Void> done : pool.invokeAll(jobs)) done.get(10, TimeUnit.SECONDS);
            try (AlertStore store = new AlertStore(context())) {
                store.prune(); assertEquals(30, store.rows("").size()); assertEquals(31, count(store, "alerts"));
                assertNotNull(store.beginDelivery(pending.id, now));
            }
        } finally { pool.shutdownNow(); }
    }
    @Test public void versionThreeBacklogIsTrimmedOnUpgradeWithoutResettingSettingsOrClaims() {
        Context context = context(); long now = System.currentTimeMillis(); context.deleteDatabase("alerts.db");
        new AlertPrefs(context).lockPopupEnabled(true);
        try (SQLiteDatabase db = context.openOrCreateDatabase("alerts.db", Context.MODE_PRIVATE, null)) {
            db.execSQL("CREATE TABLE alerts(id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)");
            db.execSQL("CREATE TABLE push_claims(id TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT 'done', expires_at INTEGER NOT NULL DEFAULT 0, seen_until INTEGER NOT NULL DEFAULT 0, session TEXT NOT NULL DEFAULT '', lease TEXT NOT NULL DEFAULT '', lease_until INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0)");
            db.beginTransaction();
            try {
                for (int i = 0; i < 1000; i++) { AlertStore.Row row = row(i, now + i); db.execSQL("INSERT INTO alerts VALUES (?, ?, ?, ?)", new Object[]{row.id, row.kind, row.text, row.at}); }
                db.execSQL("INSERT INTO push_claims(id, seen_until) VALUES (?, ?)", new Object[]{row(0, now).id, now + 172800000});
                db.setTransactionSuccessful();
            } finally { db.endTransaction(); }
            db.setVersion(3);
        }
        try (AlertStore store = new AlertStore(context)) {
            assertEquals(30, store.rows("").size()); assertEquals(30, count(store, "alerts"));
            assertEquals(5, store.getReadableDatabase().getVersion()); assertFalse(store.claimPush(row(0, now)));
            assertTrue(new AlertPrefs(context).lockPopupEnabled());
        }
    }
    @Test public void historyScreenShowsThirtyRowsAndKeepsTestStyling() throws Exception {
        long now = System.currentTimeMillis();
        try (AlertStore store = new AlertStore(context())) { for (int i = 0; i < 60; i++) store.save(row(i, now + i)); }
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            onView(withText("30건")).check(matches(isDisplayed()));
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
            Bitmap bitmap = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot(); assertNotNull(bitmap);
            ContentValues values = new ContentValues(); values.put(MediaStore.Images.Media.DISPLAY_NAME, "history-latest-thirty.png");
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/png"); values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/BlockscopeTests");
            android.net.Uri uri = context().getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values); assertNotNull(uri);
            try (java.io.OutputStream stream = context().getContentResolver().openOutputStream(uri)) { assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)); }
            finally { bitmap.recycle(); }
        }
    }
}
