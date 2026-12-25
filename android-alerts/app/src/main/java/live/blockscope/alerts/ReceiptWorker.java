package live.blockscope.alerts;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

public final class ReceiptWorker extends Worker {
    public ReceiptWorker(@NonNull Context context, @NonNull WorkerParameters parameters) { super(context, parameters); }
    static void enqueue(Context context, String id) {
        WorkManager.getInstance(context).enqueueUniqueWork("native-push-receipt-" + id, ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(ReceiptWorker.class).setInputData(new Data.Builder().putString("id", id).build())
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build());
    }
    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext();
        if (new AlertPrefs(context).token().isEmpty()) return Result.success();
        String id = getInputData().getString("id");
        if (id == null || !id.matches("[a-fA-F0-9-]{36}")) return Result.failure();
        try {
            new AlertApi(context).request("receipt", new JSONObject().put("id", id), true);
            return Result.success();
        } catch (AlertApi.ApiException error) {
            if ("native_unauthorized".equals(error.getMessage()) || "native_receipt_invalid".equals(error.getMessage())) return Result.failure();
            return getRunAttemptCount() < 5 ? Result.retry() : Result.failure();
        } catch (Exception error) { return getRunAttemptCount() < 5 ? Result.retry() : Result.failure(); }
    }
}
