package live.blockscope.alerts;

import androidx.annotation.NonNull;
import android.content.Intent;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class AlertMessagingService extends FirebaseMessagingService {
    @Override public void onNewToken(@NonNull String token) { RegistrationWorker.enqueue(this); }
    @Override public void onDeletedMessages() { RecoveryWorker.enqueue(this, true); }
    @Override public void onMessageReceived(@NonNull RemoteMessage message) {
        long receivedAt = System.currentTimeMillis();
        Map<String, String> data = message.getData();
        try {
            AlertPrefs prefs = new AlertPrefs(this);
            if (prefs.token().isEmpty()) return;
            String kind = data.get("kind");
            if (!AlertKinds.supported(kind)) return;
            if (!prefs.enabled(AlertKinds.subscription(kind))) return;
            long sentAt = 0;
            try { sentAt = Long.parseLong(data.getOrDefault("sentAt", "0")); }
            catch (NumberFormatException ignored) { /* Timing must not block the alert. */ }
            AlertStore.Row row = new AlertStore.Row(data.getOrDefault("id", ""), kind == null ? "" : kind,
                data.getOrDefault("text", ""), Long.parseLong(data.getOrDefault("at", "0")), receivedAt, sentAt);
            long expiresAt = Long.parseLong(data.getOrDefault("expiresAt", "0"));
            if (expiresAt <= 0) return;
            try (AlertStore store = new AlertStore(this)) {
                store.save(row);
                AlertDelivery.accept(this, row, expiresAt, message.getPriority() == RemoteMessage.PRIORITY_HIGH);
                AlertStore.Row saved = store.find(row.id);
                if (saved != null) {
                    prefs.pushReceived();
                    ReceiptWorker.enqueue(this, row.id);
                    if (saved.receivedAt == receivedAt && saved.slowPush()) checkForGaps();
                }
            }
        } catch (Exception ignored) { /* Invalid push data cannot launch an activity or erase local history. */ }
    }

    // A reconnect can deliver many delayed pushes together. Check once per burst.
    private static long lastGapCheck = -1;
    private void checkForGaps() {
        long now = android.os.SystemClock.elapsedRealtime();
        if (lastGapCheck >= 0 && now - lastGapCheck < 60000) return;
        RecoveryWorker.enqueue(this);
        lastGapCheck = now;
    }
}
