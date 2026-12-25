package live.blockscope.alerts;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

public final class RegistrationWorker extends Worker {
    public RegistrationWorker(@NonNull Context context, @NonNull WorkerParameters parameters) { super(context, parameters); }
    static void enqueue(Context context) {
        if (new AlertPrefs(context).token().isEmpty()) return;
        WorkManager.getInstance(context).enqueueUniqueWork("native-push-registration", ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(RegistrationWorker.class).setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build());
    }
    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext(); AlertPrefs prefs = new AlertPrefs(context);
        if (prefs.token().isEmpty()) return Result.success();
        if (!((AlertApplication) context).initializeFirebase()) return Result.failure();
        try {
            String token = Tasks.await(FirebaseMessaging.getInstance().getToken(), 25, TimeUnit.SECONDS);
            new AlertApi(context).request("device", new JSONObject().put("fcmToken", token).put("listings", prefs.enabled("listings")).put("chains", prefs.enabled("chains")), true);
            return Result.success();
        } catch (Exception error) { return getRunAttemptCount() < 8 ? Result.retry() : Result.failure(); }
    }
}
