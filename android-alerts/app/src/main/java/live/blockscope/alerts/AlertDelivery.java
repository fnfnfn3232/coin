package live.blockscope.alerts;

import android.content.Context;
import android.content.Intent;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

final class AlertDelivery {
    static String session(Context context) {
        String token = new AlertPrefs(context).token(); if (token.isEmpty()) return "";
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(); for (byte b : hash) hex.append(String.format(java.util.Locale.ROOT, "%02x", b & 255)); return hex.toString();
        } catch (Exception error) { return ""; }
    }
    static boolean accept(Context context, AlertStore.Row row, long expiresAt, boolean overlayAllowed) {
        try (AlertStore store = new AlertStore(context)) {
            if (!store.stage(row, expiresAt, session(context))) return false;
        }
        // Persist a bounded fallback before posting; it never waits on network or server acknowledgments.
        try { DeliveryWorker.enqueue(context, row.id, overlayAllowed); } catch (RuntimeException ignored) { /* The durable row is also reconciled after process restart. */ }
        deliver(context, row.id, overlayAllowed);
        return true;
    }
    static boolean deliver(Context context, String id, boolean overlayAllowed) {
        return deliver(context, id, overlayAllowed, AlertNotifications::show);
    }
    interface Poster { String post(Context context, AlertStore.Row row, long expiresAt); }
    static boolean deliver(Context context, String id, boolean overlayAllowed, Poster poster) {
        try (AlertStore store = new AlertStore(context)) {
            AlertStore.Delivery item = store.beginDelivery(id, System.currentTimeMillis());
            if (item == null) return store.pending(id);
            AlertPrefs prefs = new AlertPrefs(context);
            String outcome;
            if (!item.session.equals(session(context)) || !prefs.enabled("listing".equals(item.row.kind) ? "listings" : "chains")) outcome = "disabled";
            else outcome = poster.post(context, item.row, item.expiresAt);
            boolean retry = store.finishDelivery(item, outcome);
            if (!"disabled".equals(outcome)) prefs.notificationAttempt(outcome);
            if ("posted".equals(outcome)) {
                boolean overlay = overlayAllowed && AlertOverlayService.request(context, id, item.expiresAt);
                context.sendBroadcast(new Intent(BuildConfig.APPLICATION_ID + ".ALERT_RECEIVED").putExtra("alertId", id).putExtra("expiresAt", item.expiresAt)
                    .putExtra("overlayRequested", overlay).setPackage(context.getPackageName()));
            }
            return retry;
        }
    }
    private AlertDelivery() { }
}
