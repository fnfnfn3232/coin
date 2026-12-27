package live.blockscope.alerts;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.TimeUnit;

public final class DisplayHealthWorker extends Worker {
    static final String WORK = "native-display-health";
    public DisplayHealthWorker(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }
    static void schedule(Context context) {
        AlertPrefs prefs = new AlertPrefs(context); WorkManager manager = WorkManager.getInstance(context);
        if (!prefs.lockPopupEnabled() || !prefs.enabled("listings") && !prefs.enabled("chains") && !prefs.enabled("wallets") || !prefs.hasPairing()) {
            manager.cancelUniqueWork(WORK); DisplayHealth.check(context); return;
        }
        manager.enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(DisplayHealthWorker.class, 15, TimeUnit.MINUTES).setInitialDelay(15, TimeUnit.MINUTES).build());
    }
    @NonNull @Override public Result doWork() { DisplayHealth.check(getApplicationContext()); return Result.success(); }
}
