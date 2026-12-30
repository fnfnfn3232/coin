package live.blockscope.alerts;

import android.Manifest;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class DeliveryRecoveryTest {
    @Rule public GrantPermissionRule notifications = GrantPermissionRule.grant(Manifest.permission.POST_NOTIFICATIONS);
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    private AlertStore.Row row() { return new AlertStore.Row(UUID.randomUUID().toString(), "listing", "[테스트] GUN/KRW | 시총 약 100억원\n로컬 복구 검증 · 실제 공지 아님", System.currentTimeMillis()); }
    private String pair() throws Exception {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.clear();
        prefs.pair(new JSONObject().put("token", "synthetic-delivery-session-" + UUID.randomUUID()).put("firebase", new JSONObject()));
        prefs.enabled("updates", false); return AlertDelivery.session(context());
    }
    @Test public void durablePendingSurvivesRestartAndExpiredLeaseCannotOverwriteCompletion() throws Exception {
        String session = pair(); AlertStore.Row row = row(); long now = System.currentTimeMillis(), leaseUntil; AlertStore.Delivery first;
        try (AlertStore store = new AlertStore(context())) {
            assertTrue(store.stage(row, now + 120000, session)); first = store.beginDelivery(row.id, now); assertNotNull(first);
            assertNull("Only one concurrent owner may post", store.beginDelivery(row.id, now + 1));
            try (android.database.Cursor c = store.getReadableDatabase().rawQuery("SELECT lease_until FROM push_claims WHERE id = ?", new String[]{row.id})) { assertTrue(c.moveToFirst()); leaseUntil = c.getLong(0); }
        }
        try (AlertStore store = new AlertStore(context())) {
            AlertStore.Delivery recovered = store.beginDelivery(row.id, leaseUntil + 1); assertNotNull(recovered); assertNotEquals(first.lease, recovered.lease);
            assertFalse(store.finishDelivery(recovered, "posted"));
            assertFalse("A late failing owner cannot resurrect a posted alert", store.finishDelivery(first, "failed"));
            assertNull(store.beginDelivery(row.id, now + 60000));
        } finally { new AlertPrefs(context()).clear(); }
    }
    @Test public void transientDisplayFailureRetriesButSuccessfulOrBlockedAlertsDoNot() throws Exception {
        String session = pair(); AlertStore.Row row = row(); AtomicInteger attempts = new AtomicInteger();
        try (AlertStore store = new AlertStore(context())) { assertTrue(store.stage(row, System.currentTimeMillis() + 60000, session)); }
        assertTrue(AlertDelivery.deliver(context(), row.id, false, (c, r, e) -> { attempts.incrementAndGet(); return "failed"; }));
        assertFalse(AlertDelivery.deliver(context(), row.id, false, (c, r, e) -> { attempts.incrementAndGet(); return "posted"; }));
        assertFalse(AlertDelivery.deliver(context(), row.id, false, (c, r, e) -> { fail("Completed alerts must not be posted twice"); return "posted"; }));
        assertEquals(2, attempts.get());
        AlertStore.Row blocked = row();
        try (AlertStore store = new AlertStore(context())) { store.stage(blocked, System.currentTimeMillis() + 60000, session); }
        assertFalse(AlertDelivery.deliver(context(), blocked.id, false, (c, r, e) -> "permission_blocked"));
        new AlertPrefs(context()).clear();
    }
    @Test public void successfulIncomingDisplayNeedsNoFallbackWork() throws Exception {
        pair(); AlertStore.Row row = row(); AtomicInteger primary = new AtomicInteger(), fallback = new AtomicInteger();
        try {
            assertTrue(AlertDelivery.accept(context(), row, System.currentTimeMillis() + 60000, true,
                (c, r, e) -> { primary.incrementAndGet(); return "posted"; },
                (c, id, overlay) -> {
                    fallback.incrementAndGet();
                    assertEquals("Immediate display must run before any fallback is scheduled", 1, primary.get());
                    assertFalse(AlertDelivery.deliver(c, id, false, (workerContext, workerRow, expiry) -> {
                        fail("The fallback must not take the immediate FCM display path"); return "posted";
                    }));
                }));
            assertEquals(1, primary.get()); assertEquals(0, fallback.get());
            try (AlertStore store = new AlertStore(context())) { assertFalse(store.pending(row.id)); }
        } finally { new AlertPrefs(context()).clear(); }
    }
    @Test public void failedIncomingDisplayStillSchedulesAnImmediateFallback() throws Exception {
        pair(); AlertStore.Row row = row(); AtomicInteger primary = new AtomicInteger(), fallback = new AtomicInteger();
        try {
            assertTrue(AlertDelivery.accept(context(), row, System.currentTimeMillis() + 60000, false,
                (c, r, e) -> { primary.incrementAndGet(); return "failed"; },
                (c, id, overlay) -> {
                    assertEquals(1, primary.get()); fallback.incrementAndGet();
                    assertFalse(AlertDelivery.deliver(c, id, false, (workerContext, workerRow, expiry) -> "posted"));
                }));
            assertEquals(1, fallback.get());
            try (AlertStore store = new AlertStore(context())) { assertFalse(store.pending(row.id)); }
        } finally { new AlertPrefs(context()).clear(); }
    }
    @Test public void interruptedIncomingDisplayRetainsItsDurableFallback() throws Exception {
        pair(); AlertStore.Row row = row(); AtomicInteger fallback = new AtomicInteger();
        try {
            assertThrows(IllegalStateException.class, () -> AlertDelivery.accept(context(), row, System.currentTimeMillis() + 60000, false,
                (c, r, e) -> { throw new IllegalStateException("synthetic interrupted post"); },
                (c, id, overlay) -> fallback.incrementAndGet()));
            assertEquals(1, fallback.get());
            try (AlertStore store = new AlertStore(context())) { assertTrue(store.pending(row.id)); }
        } finally { new AlertPrefs(context()).clear(); }
    }
    @Test public void incomingStageAndClaimAreAtomicAgainstAnAlreadyRunningFallback() throws Exception {
        String session = pair(); AlertStore.Row row = row();
        try (AlertStore store = new AlertStore(context())) {
            AlertStore.Delivery incoming = store.reserveIncoming(row, System.currentTimeMillis() + 60000, session); assertNotNull(incoming);
            assertTrue(AlertDelivery.deliver(context(), row.id, false, (c, r, e) -> { fail("The reserved incoming display cannot be stolen"); return "posted"; }));
            assertFalse(store.finishDelivery(incoming, "posted"));
        } finally { new AlertPrefs(context()).clear(); }
    }
    @Test public void failuresAreBoundedAndRepairedSettingsCannotReplayClearedHistory() throws Exception {
        String session = pair(); AlertStore.Row row = row();
        try (AlertStore store = new AlertStore(context())) { store.stage(row, System.currentTimeMillis() + 60000, session); }
        for (int i = 0; i < 3; i++) assertEquals(i < 2, AlertDelivery.deliver(context(), row.id, false, (c, r, e) -> "failed"));
        try (AlertStore store = new AlertStore(context())) {
            assertFalse(store.pending(row.id)); store.clear();
            assertFalse("Clearing local history must retain push deduplication", store.stage(row, System.currentTimeMillis() + 60000, session));
        } finally { new AlertPrefs(context()).clear(); }
    }
    @Test public void concurrentWorkersShareOneLeaseAndSessionReplacementPreventsOldPosting() throws Exception {
        String session = pair(); AlertStore.Row row = row();
        try (AlertStore store = new AlertStore(context())) { store.stage(row, System.currentTimeMillis() + 60000, session); }
        java.util.concurrent.ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Callable<AlertStore.Delivery> claim = () -> { try (AlertStore store = new AlertStore(context())) { return store.beginDelivery(row.id, System.currentTimeMillis()); } };
            java.util.List<java.util.concurrent.Future<AlertStore.Delivery>> results = pool.invokeAll(java.util.Arrays.asList(claim, claim));
            assertEquals(1, results.stream().filter(f -> { try { return f.get(5, TimeUnit.SECONDS) != null; } catch (Exception e) { throw new AssertionError(e); } }).count());
        } finally { pool.shutdownNow(); }
        AlertStore.Row old = row();
        try (AlertStore store = new AlertStore(context())) { store.stage(old, System.currentTimeMillis() + 60000, session); }
        pair();
        assertFalse(AlertDelivery.deliver(context(), old.id, false, (c, r, e) -> { fail("An old session must never post under a new pairing"); return "posted"; }));
        new AlertPrefs(context()).clear();
    }
    @Test public void recoveryUsesOnlyFreshServerExpiryAndNeverClaimsAnActualPushReceipt() throws Exception {
        String session = pair(); AlertStore.Row row = row(), expired = row(), unknownExpiry = row(); long expiry = System.currentTimeMillis() + 60000;
        JSONArray values = new JSONArray().put(value(row, expiry)).put(value(expired, System.currentTimeMillis() - 1)).put(value(unknownExpiry, 0));
        try {
            assertEquals(1, RecoveryWorker.recover(context(), new JSONObject().put("alerts", values), session));
            long until = android.os.SystemClock.elapsedRealtime() + 5000;
            try (AlertStore store = new AlertStore(context())) { while (store.pending(row.id) && android.os.SystemClock.elapsedRealtime() < until) android.os.SystemClock.sleep(20); assertFalse(store.pending(row.id)); }
            assertEquals(0, RecoveryWorker.recover(context(), new JSONObject().put("alerts", values), session));
            assertEquals("Recovered history is not proof of FCM arrival", 0, new AlertPrefs(context()).lastPushAt());
            try (AlertStore store = new AlertStore(context())) { assertNull(store.find(expired.id)); assertNull(store.find(unknownExpiry.id)); }
            assertFalse(context().getPackageManager().getReceiverInfo(new ComponentName(context(), AlertRestartReceiver.class), 0).exported);
        } finally {
            context().getSystemService(NotificationManager.class).cancel(row.id, 0);
            androidx.work.WorkManager.getInstance(context()).cancelUniqueWork("native-display-" + row.id).getResult().get(5, TimeUnit.SECONDS);
            new AlertPrefs(context()).clear();
        }
    }
    private JSONObject value(AlertStore.Row row, long expiry) throws Exception {
        return new JSONObject().put("id", row.id).put("kind", row.kind).put("text", row.text).put("at", row.at).put("expiresAt", expiry);
    }
    @Test public void versionTwoClaimsAndHistoryUpgradeWithoutReplayingDeliveredAlerts() throws Exception {
        Context context = context(); context.deleteDatabase("alerts.db"); AlertStore.Row row = row();
        try (android.database.sqlite.SQLiteDatabase db = context.openOrCreateDatabase("alerts.db", Context.MODE_PRIVATE, null)) {
            db.execSQL("CREATE TABLE alerts(id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)");
            db.execSQL("CREATE TABLE push_claims(id TEXT PRIMARY KEY)");
            db.execSQL("INSERT INTO alerts VALUES (?, ?, ?, ?)", new Object[]{row.id, row.kind, row.text, row.at});
            db.execSQL("INSERT INTO push_claims VALUES (?)", new Object[]{row.id}); db.setVersion(2);
        }
        try (AlertStore store = new AlertStore(context)) { assertNotNull(store.find(row.id)); assertFalse(store.claimPush(row)); assertTrue(store.pendingIds().isEmpty()); }
    }
}
