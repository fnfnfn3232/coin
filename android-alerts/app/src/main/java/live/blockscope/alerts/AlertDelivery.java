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
        return accept(context, row, expiresAt, overlayAllowed, AlertNotifications::show, DeliveryWorker::enqueue);
    }
    interface Scheduler { void enqueue(Context context, String id, boolean overlayAllowed); }
    static boolean accept(Context context, AlertStore.Row row, long expiresAt, boolean overlayAllowed, Poster poster, Scheduler scheduler) {
        try (AlertStore store = new AlertStore(context)) {
            // Claim in the receiving callback before any fallback can take ownership.
            AlertStore.Delivery item = store.reserveIncoming(row, expiresAt, session(context));
            if (item == null && !store.pending(row.id)) return false;
            try {
                if (item != null) postClaimed(context, store, item, overlayAllowed, poster);
            } finally {
                try { if (store.pending(row.id)) scheduler.enqueue(context, row.id, overlayAllowed); } catch (RuntimeException ignored) { /* A restart also reconciles the durable row. */ }
            }
            return true;
        }
    }
    static boolean deliver(Context context, String id, boolean overlayAllowed) {
        return deliver(context, id, overlayAllowed, AlertNotifications::show);
    }
    interface Poster { String post(Context context, AlertStore.Row row, long expiresAt); }
    static boolean deliver(Context context, String id, boolean overlayAllowed, Poster poster) {
        try (AlertStore store = new AlertStore(context)) {
            AlertStore.Delivery item = store.beginDelivery(id, System.currentTimeMillis());
            if (item == null) return store.pending(id);
            return postClaimed(context, store, item, overlayAllowed, poster);
        }
    }
    private static boolean postClaimed(Context context, AlertStore store, AlertStore.Delivery item, boolean overlayAllowed, Poster poster) {
            String id = item.row.id;
            AlertPrefs prefs = new AlertPrefs(context);
            String outcome;
            if (!item.session.equals(session(context)) || !prefs.enabled(AlertKinds.subscription(item.row.kind))) outcome = "disabled";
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
    private AlertDelivery() { }
}
