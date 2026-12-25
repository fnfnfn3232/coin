package live.blockscope.alerts;

import androidx.annotation.NonNull;
import android.content.Intent;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class AlertMessagingService extends FirebaseMessagingService {
    @Override public void onNewToken(@NonNull String token) { RegistrationWorker.enqueue(this); }
    @Override public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        try {
            AlertPrefs prefs = new AlertPrefs(this);
            if (prefs.token().isEmpty()) return;
            String kind = data.get("kind");
            if (!"listing".equals(kind) && !"chain".equals(kind)) return;
            if (!prefs.enabled("chain".equals(kind) ? "chains" : "listings")) return;
            AlertStore.Row row = new AlertStore.Row(data.getOrDefault("id", ""), kind == null ? "" : kind,
                data.getOrDefault("text", ""), Long.parseLong(data.getOrDefault("at", "0")));
            long expiresAt = Long.parseLong(data.getOrDefault("expiresAt", "0"));
            if (expiresAt <= 0) return;
            try (AlertStore store = new AlertStore(this)) {
                if (store.claimPush(row)) {
                    prefs.notificationAttempt(AlertNotifications.show(this, row, expiresAt));
                    boolean overlay = message.getPriority() == RemoteMessage.PRIORITY_HIGH && AlertOverlayService.request(this, row.id, expiresAt);
                    sendBroadcast(new Intent(BuildConfig.APPLICATION_ID + ".ALERT_RECEIVED").putExtra("alertId", row.id).putExtra("expiresAt", expiresAt)
                        .putExtra("overlayRequested", overlay).setPackage(getPackageName()));
                }
                if (store.find(row.id) != null) {
                    prefs.pushReceived();
                    ReceiptWorker.enqueue(this, row.id);
                }
            }
        } catch (Exception ignored) { /* Invalid push data cannot launch an activity or erase local history. */ }
    }
}
