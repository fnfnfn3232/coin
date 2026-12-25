package live.blockscope.alerts;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.util.ArrayList;
import java.util.List;

final class AlertStore extends SQLiteOpenHelper {
    static final class Row {
        final String id, kind, text; final long at;
        Row(String id, String kind, String text, long at) { this.id = id; this.kind = kind; this.text = text; this.at = at; }
        boolean isTest() { return text.startsWith("[테스트"); }
        String title() {
            String title = kind.equals("listing") ? "업비트 원화상장 공지" : "체인 중단 감지";
            return isTest() ? "[테스트] " + title : "\u2726 " + title + " \u2726";
        }
    }
    AlertStore(Context context) { super(context, "alerts.db", null, 2); }
    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE alerts(id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)");
        createPushClaims(db);
    }
    private void createPushClaims(SQLiteDatabase db) { db.execSQL("CREATE TABLE IF NOT EXISTS push_claims(id TEXT PRIMARY KEY)"); }
    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) { if (oldVersion < 2) createPushClaims(db); }
    private boolean valid(Row row) { return row.id != null && row.id.matches("[a-fA-F0-9-]{36}") && ("listing".equals(row.kind) || "chain".equals(row.kind)) && row.text != null && row.text.length() <= 4000 && row.at > 0; }
    synchronized boolean save(Row row) {
        if (!valid(row)) return false;
        ContentValues values = new ContentValues(); values.put("id", row.id); values.put("kind", row.kind); values.put("body", row.text); values.put("at", row.at);
        boolean inserted = getWritableDatabase().insertWithOnConflict("alerts", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1;
        getWritableDatabase().execSQL("DELETE FROM alerts WHERE id NOT IN (SELECT id FROM alerts ORDER BY at DESC LIMIT 1000)");
        return inserted;
    }
    synchronized boolean claimPush(Row row) {
        if (!valid(row)) return false;
        save(row);
        ContentValues values = new ContentValues(); values.put("id", row.id);
        boolean claimed = getWritableDatabase().insertWithOnConflict("push_claims", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1;
        getWritableDatabase().execSQL("DELETE FROM push_claims WHERE id NOT IN (SELECT id FROM alerts)");
        return claimed;
    }
    List<Row> rows(String kind) {
        ArrayList<Row> rows = new ArrayList<>();
        try (Cursor cursor = getReadableDatabase().query("alerts", null, kind.isEmpty() ? null : "kind = ?", kind.isEmpty() ? null : new String[]{kind}, null, null, "at DESC", "200")) {
            while (cursor.moveToNext()) rows.add(new Row(cursor.getString(cursor.getColumnIndexOrThrow("id")), cursor.getString(cursor.getColumnIndexOrThrow("kind")), cursor.getString(cursor.getColumnIndexOrThrow("body")), cursor.getLong(cursor.getColumnIndexOrThrow("at"))));
        }
        return rows;
    }
    Row find(String id) {
        try (Cursor cursor = getReadableDatabase().query("alerts", null, "id = ?", new String[]{id}, null, null, null, "1")) {
            return cursor.moveToFirst() ? new Row(cursor.getString(cursor.getColumnIndexOrThrow("id")), cursor.getString(cursor.getColumnIndexOrThrow("kind")), cursor.getString(cursor.getColumnIndexOrThrow("body")), cursor.getLong(cursor.getColumnIndexOrThrow("at"))) : null;
        }
    }
    void clear() { getWritableDatabase().delete("alerts", null, null); getWritableDatabase().delete("push_claims", null, null); }
}
