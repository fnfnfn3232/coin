package live.blockscope.alerts;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

public final class RecoveryWorker extends Worker {
    static final String PERIODIC = "native-alert-health", ONCE = "native-alert-recovery";
    public RecoveryWorker(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }
    private static Constraints network() { return new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build(); }
    static void schedule(Context context) {
        WorkManager manager = WorkManager.getInstance(context);
        if (new AlertPrefs(context).token().isEmpty()) { manager.cancelUniqueWork(PERIODIC); manager.cancelUniqueWork(ONCE); return; }
        manager.enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(RecoveryWorker.class, 6, TimeUnit.HOURS).setInitialDelay(6, TimeUnit.HOURS).setInputData(new Data.Builder().putBoolean("periodic", true).build())
                .setConstraints(network()).setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build());
    }
    static void enqueue(Context context) {
        enqueue(context, false);
    }
    static void enqueue(Context context, boolean urgent) {
        if (new AlertPrefs(context).token().isEmpty()) return;
        new AlertPrefs(context).requestRecovery();
        OneTimeWorkRequest.Builder work = new OneTimeWorkRequest.Builder(RecoveryWorker.class).setConstraints(network()).setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS);
        if (urgent && android.os.Build.VERSION.SDK_INT >= 31) work.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        WorkManager.getInstance(context).enqueueUniqueWork(ONCE, ExistingWorkPolicy.APPEND_OR_REPLACE, work.build());
    }
    static int recover(Context context, JSONObject response, String session) {
        if (!session.equals(AlertDelivery.session(context))) return 0;
        AlertPrefs prefs = new AlertPrefs(context); JSONArray rows = response.optJSONArray("alerts"); int count = 0;
        if (rows == null) return 0;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject value = rows.optJSONObject(i); if (value == null) continue;
            String kind = value.optString("kind");
            if ((!"listing".equals(kind) && !"chain".equals(kind)) || !prefs.enabled("listing".equals(kind) ? "listings" : "chains")) continue;
            long expires = value.optLong("expiresAt"); if (expires <= System.currentTimeMillis()) continue;
            if (!session.equals(AlertDelivery.session(context))) break;
            AlertStore.Row row = new AlertStore.Row(value.optString("id"), kind, value.optString("text"), value.optLong("at"));
            if (AlertDelivery.accept(context, row, expires, false)) count++;
        } return count;
    }
    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext(); AlertPrefs prefs = new AlertPrefs(context); String session = AlertDelivery.session(context);
        if (session.isEmpty()) return Result.success();
        String device = prefs.token(); long revision = prefs.recoveryRequested();
        if (!getInputData().getBoolean("periodic", false) && revision == prefs.recoveryCompleted()) return Result.success();
        try {
            DeliveryWorker.reconcile(context);
            JSONObject status = new AlertApi(context).request("status", null, true);
            if (!session.equals(AlertDelivery.session(context))) return Result.success();
            if (!status.optBoolean("connected") || "native_token_expired".equals(status.optString("error"))) {
                if (!((AlertApplication) context).initializeFirebase()) throw new IllegalStateException("firebase_unavailable");
                if ("native_token_expired".equals(status.optString("error"))) Tasks.await(FirebaseMessaging.getInstance().deleteToken(), 25, TimeUnit.SECONDS);
                RegistrationWorker.enqueue(context);
            } else RegistrationWorker.reconcile(context);
            long before = 0; String cursor = "";
            for (int page = 0; page < 20 && !isStopped(); page++) {
                JSONObject history = new AlertApi(context).freshHistory(before, cursor);
                if (!session.equals(AlertDelivery.session(context))) return Result.success();
                recover(context, history, session);
                long next = history.optLong("nextBefore"); String id = history.optString("nextBeforeId", "");
                if (next <= 0 || id.isEmpty()) break;
                if (next > before && before > 0 || next == before && id.compareTo(cursor) >= 0) throw new IllegalStateException("recovery_cursor");
                before = next; cursor = id;
            }
            if (prefs.acknowledgeRecovery(revision, device)) prefs.recoveryChecked(""); return Result.success();
        } catch (Exception error) {
            if (!session.equals(AlertDelivery.session(context))) return Result.success();
            prefs.recoveryChecked("native_unauthorized".equals(error.getMessage()) ? "기기 연결 확인 필요" : "연결 복구 대기");
            return "native_unauthorized".equals(error.getMessage()) || getRunAttemptCount() >= 3 ? Result.failure() : Result.retry();
        }
    }
}
