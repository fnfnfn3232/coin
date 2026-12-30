package live.blockscope.alerts;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.TimeUnit;

public final class DeliveryWorker extends Worker {
    public DeliveryWorker(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }
    static void enqueue(Context context, String id, boolean overlayAllowed) {
        OneTimeWorkRequest.Builder work = new OneTimeWorkRequest.Builder(DeliveryWorker.class)
            .setInputData(new Data.Builder().putString("id", id).putBoolean("overlay", overlayAllowed).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS);
        if (android.os.Build.VERSION.SDK_INT >= 31) work.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        WorkManager.getInstance(context).enqueueUniqueWork("native-display-" + id, ExistingWorkPolicy.KEEP, work.build());
    }
    static void reconcile(Context context) {
        WorkManager.getInstance(context).enqueueUniqueWork("native-display-reconcile", ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(DeliveryWorker.class).build());
    }
    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext(); String id = getInputData().getString("id");
        try {
            if (id == null) {
                try (AlertStore store = new AlertStore(context)) { store.prune(); for (String pending : store.pendingIds()) enqueue(context, pending, false); }
                return Result.success();
            }
            if (!id.matches("[a-fA-F0-9-]{36}")) return Result.failure();
            boolean pending = AlertDelivery.deliver(context, id, getRunAttemptCount() == 0 && getInputData().getBoolean("overlay", false));
            return pending && getRunAttemptCount() < 5 ? Result.retry() : Result.success();
        } catch (RuntimeException error) { return getRunAttemptCount() < 5 ? Result.retry() : Result.failure(); }
    }
}
