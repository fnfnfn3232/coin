package live.blockscope.alerts;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.util.ArrayList;
import java.util.List;

final class AlertStore extends SQLiteOpenHelper {
    static final int HISTORY_LIMIT = 30;
    private final Context context;
    static final class Row {
        final String id, kind, text; final long at;
        final long receivedAt, sentAt;
        Row(String id, String kind, String text, long at) { this(id, kind, text, at, 0, 0); }
        Row(String id, String kind, String text, long at, long receivedAt, long sentAt) {
            this.id = id; this.kind = kind; this.text = text; this.at = at;
            this.receivedAt = receivedAt; this.sentAt = sentAt;
        }
        private String seconds(long ms) { return String.format(java.util.Locale.KOREA, "%.2f초", ms / 1000.0); }
        boolean slowNotice() {
            return !isTest() && !"chain".equals(kind) && at > 0 && receivedAt >= at
                && receivedAt >= sentAt && receivedAt - at >= 5000;
        }
        boolean slowPush() {
            return slowNotice() && sentAt >= at && receivedAt - sentAt >= 5000;
        }
        String timing() {
            if (receivedAt == 0) return "푸시 수신 시각 미기록";
            if (receivedAt < at || sentAt > receivedAt) return "기기 시각 차이로 지연 측정 불가";
            String start = isTest() ? "테스트 생성" : kind.equals("chain") ? "감지" : "공지";
            return (slowNotice() ? "지연 감지 · " : "") + start + " → 기기 수신 약 " + seconds(receivedAt - at)
                + (sentAt >= at ? "\n발송 요청까지 " + seconds(sentAt - at) + " · 요청 후 " + seconds(receivedAt - sentAt) : "");
        }
        boolean isTest() { return text.startsWith("[테스트"); }
        boolean isDesignation() { return kind.equals("wallet") && text.startsWith("[업비트 유의종목 지정]"); }
        String title() {
            String title = kind.equals("listing") ? "업비트 원화상장 공지" : kind.equals("wallet") ? "업비트 즉시 입출금 중단 공지" : "체인 중단 감지";
            if (isDesignation()) title = "업비트 유의종목 지정";
            return isTest() ? "[테스트] " + title : "\u2726 " + title + " \u2726";
        }
    }
    AlertStore(Context context) { super(context, "alerts.db", null, 5); this.context = context.getApplicationContext(); }
    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE alerts(id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, received_at INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL DEFAULT 0)");
        historyIndex(db);
        createPushClaims(db);
    }
    private void historyIndex(SQLiteDatabase db) {
        db.execSQL("CREATE INDEX IF NOT EXISTS alerts_recent ON alerts(at DESC, id DESC)");
    }
    private void createPushClaims(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS push_claims(id TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT 'done', expires_at INTEGER NOT NULL DEFAULT 0, seen_until INTEGER NOT NULL DEFAULT 0, session TEXT NOT NULL DEFAULT '', lease TEXT NOT NULL DEFAULT '', lease_until INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0)");
        claimIndexes(db);
    }
    private void claimIndexes(SQLiteDatabase db) {
        db.execSQL("CREATE INDEX IF NOT EXISTS push_claims_retention ON push_claims(seen_until)");
        db.execSQL("CREATE INDEX IF NOT EXISTS push_claims_pending ON push_claims(state, expires_at)");
    }
    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 5) {
            db.execSQL("ALTER TABLE alerts ADD COLUMN received_at INTEGER NOT NULL DEFAULT 0");
            db.execSQL("ALTER TABLE alerts ADD COLUMN sent_at INTEGER NOT NULL DEFAULT 0");
        }
        if (oldVersion < 2) createPushClaims(db);
        else if (oldVersion < 3) {
            for (String column : new String[]{"state TEXT NOT NULL DEFAULT 'done'", "expires_at INTEGER NOT NULL DEFAULT 0", "seen_until INTEGER NOT NULL DEFAULT 0", "session TEXT NOT NULL DEFAULT ''", "lease TEXT NOT NULL DEFAULT ''", "lease_until INTEGER NOT NULL DEFAULT 0", "attempts INTEGER NOT NULL DEFAULT 0"}) db.execSQL("ALTER TABLE push_claims ADD COLUMN " + column);
        }
        if (oldVersion < 3) db.execSQL("UPDATE push_claims SET seen_until = ? WHERE seen_until = 0", new Object[]{System.currentTimeMillis() + 172800000});
        claimIndexes(db);
        historyIndex(db);
        prune(db);
    }
    private boolean valid(Row row) { return row.id != null && row.id.matches("[a-fA-F0-9-]{36}") && AlertKinds.supported(row.kind) && row.text != null && row.text.length() <= 4000 && row.at > 0; }
    synchronized boolean save(Row row) {
        if (!valid(row)) return false;
        ContentValues values = new ContentValues(); values.put("id", row.id); values.put("kind", row.kind); values.put("body", row.text); values.put("at", row.at);
        values.put("received_at", row.receivedAt); values.put("sent_at", row.sentAt);
        boolean inserted = getWritableDatabase().insertWithOnConflict("alerts", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1;
        if (!inserted && row.receivedAt > 0) getWritableDatabase().execSQL(
            "UPDATE alerts SET received_at = ?, sent_at = ? WHERE id = ? AND received_at = 0",
            new Object[]{row.receivedAt, row.sentAt, row.id});
        prune(getWritableDatabase());
        return inserted;
    }
    synchronized void prune() { prune(getWritableDatabase()); }
    private void prune(SQLiteDatabase db) {
        long now = System.currentTimeMillis();
        AlertPrefs prefs = new AlertPrefs(context);
        String popup = PopupSession.held(prefs, prefs.popupId(), now) ? prefs.popupId() : "";
        // Fresh notification intents and a live popup must still resolve their payloads.
        db.execSQL("DELETE FROM alerts WHERE id NOT IN (SELECT id FROM alerts ORDER BY at DESC, id DESC LIMIT " + HISTORY_LIMIT + ") AND id NOT IN (SELECT id FROM push_claims WHERE expires_at > ?) AND id <> ?", new Object[]{now, popup});
        db.delete("push_claims", "seen_until < ?", new String[]{String.valueOf(now)});
    }
    synchronized boolean claimPush(Row row) {
        if (!valid(row)) return false;
        save(row);
        ContentValues values = new ContentValues(); values.put("id", row.id);
        values.put("seen_until", System.currentTimeMillis() + 172800000);
        boolean claimed = getWritableDatabase().insertWithOnConflict("push_claims", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1;
        getWritableDatabase().delete("push_claims", "seen_until < ?", new String[]{String.valueOf(System.currentTimeMillis())});
        return claimed;
    }
    static final class Delivery {
        final Row row; final String lease, session; final long expiresAt;
        Delivery(Row row, String lease, String session, long expiresAt) { this.row = row; this.lease = lease; this.session = session; this.expiresAt = expiresAt; }
    }
    boolean stage(Row row, long expiresAt, String session) {
        if (!valid(row) || expiresAt <= System.currentTimeMillis() || session.isEmpty()) return false;
        SQLiteDatabase db = getWritableDatabase(); db.beginTransaction();
        try {
            ContentValues values = new ContentValues(); values.put("id", row.id); values.put("state", "pending"); values.put("expires_at", expiresAt);
            values.put("seen_until", System.currentTimeMillis() + 172800000); values.put("session", session);
            db.insertWithOnConflict("push_claims", null, values, SQLiteDatabase.CONFLICT_IGNORE);
            save(row);
            db.delete("push_claims", "seen_until < ?", new String[]{String.valueOf(System.currentTimeMillis())});
            boolean pending;
            try (Cursor c = db.rawQuery("SELECT id FROM push_claims WHERE id = ? AND state = 'pending' AND session = ?", new String[]{row.id, session})) { pending = c.moveToFirst(); }
            db.setTransactionSuccessful(); return pending;
        } finally { db.endTransaction(); }
    }
    Delivery beginDelivery(String id, long now) {
        SQLiteDatabase db = getWritableDatabase(); db.beginTransaction();
        now = Math.max(now, System.currentTimeMillis());
        try (Cursor c = db.rawQuery("SELECT session, expires_at FROM push_claims WHERE id = ? AND state = 'pending' AND attempts < 3 AND expires_at > ? AND (lease_until <= ? OR lease_until > ?)", new String[]{id, String.valueOf(now), String.valueOf(now), String.valueOf(now + 30000)})) {
            if (!c.moveToFirst()) return null;
            Row row = find(id); if (row == null) return null;
            String lease = java.util.UUID.randomUUID().toString();
            db.execSQL("UPDATE push_claims SET lease = ?, lease_until = ?, attempts = attempts + 1 WHERE id = ?", new Object[]{lease, now + 30000, id});
            Delivery result = new Delivery(row, lease, c.getString(0), c.getLong(1)); db.setTransactionSuccessful(); return result;
        } finally { db.endTransaction(); }
    }
    Delivery reserveIncoming(Row row, long expiresAt, String session) {
        // The outer transaction keeps staging and the receiving callback's claim atomic.
        SQLiteDatabase db = getWritableDatabase(); db.beginTransaction();
        try {
            if (!stage(row, expiresAt, session)) return null;
            Delivery result = beginDelivery(row.id, System.currentTimeMillis());
            db.setTransactionSuccessful(); return result;
        } finally { db.endTransaction(); }
    }
    boolean finishDelivery(Delivery delivery, String outcome) {
        SQLiteDatabase db = getWritableDatabase();
        db.execSQL("UPDATE push_claims SET state = CASE WHEN ? = 'failed' AND attempts < 3 THEN 'pending' ELSE 'done' END, lease = '', lease_until = 0 WHERE id = ? AND lease = ?", new Object[]{outcome, delivery.row.id, delivery.lease});
        return pending(delivery.row.id);
    }
    boolean pending(String id) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id FROM push_claims WHERE id = ? AND state = 'pending' AND expires_at > ? AND attempts < 3", new String[]{id, String.valueOf(System.currentTimeMillis())})) { return c.moveToFirst(); }
    }
    List<String> pendingIds() {
        ArrayList<String> result = new ArrayList<>();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT p.id FROM push_claims p JOIN alerts a ON a.id = p.id WHERE p.state = 'pending' AND p.expires_at > ? AND p.attempts < 3 ORDER BY a.at LIMIT 50", new String[]{String.valueOf(System.currentTimeMillis())})) {
            while (c.moveToNext()) result.add(c.getString(0));
        } return result;
    }
    private Row readRow(Cursor c) {
        return new Row(c.getString(c.getColumnIndexOrThrow("id")), c.getString(c.getColumnIndexOrThrow("kind")),
            c.getString(c.getColumnIndexOrThrow("body")), c.getLong(c.getColumnIndexOrThrow("at")),
            c.getLong(c.getColumnIndexOrThrow("received_at")), c.getLong(c.getColumnIndexOrThrow("sent_at")));
    }
    List<Row> rows(String kind) {
        ArrayList<Row> rows = new ArrayList<>();
        try (Cursor cursor = getReadableDatabase().rawQuery("SELECT * FROM (SELECT * FROM alerts ORDER BY at DESC, id DESC LIMIT " + HISTORY_LIMIT + ")" + (kind.isEmpty() ? "" : " WHERE kind = ?") + " ORDER BY at DESC, id DESC", kind.isEmpty() ? null : new String[]{kind})) {
            while (cursor.moveToNext()) rows.add(readRow(cursor));
        }
        return rows;
    }
    Row find(String id) {
        try (Cursor cursor = getReadableDatabase().query("alerts", null, "id = ?", new String[]{id}, null, null, null, "1")) {
            return cursor.moveToFirst() ? readRow(cursor) : null;
        }
    }
    void clear() {
        SQLiteDatabase db = getWritableDatabase(); db.beginTransaction();
        try { db.execSQL("UPDATE push_claims SET state = 'done', lease = '', lease_until = 0"); db.delete("alerts", null, null); db.setTransactionSuccessful(); }
        finally { db.endTransaction(); }
    }
}
