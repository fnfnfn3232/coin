package live.blockscope.alerts;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.Operation;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.File;
import java.util.concurrent.TimeUnit;
import java.util.List;
import androidx.work.WorkInfo;
import org.json.JSONObject;

public final class UpdateWorker extends Worker {
    static final String ACTION = BuildConfig.APPLICATION_ID + ".UPDATE_STATE";
    static final String CHECK = "native-app-update-check";
    private static final String PERIODIC = "native-app-update-periodic", CHANNEL = "app-updates-v1";
    private static synchronized long nextOrder(Context context) {
        android.content.SharedPreferences prefs = context.getSharedPreferences("native-update-scheduler", Context.MODE_PRIVATE);
        long next = Math.max(System.currentTimeMillis(), prefs.getLong("order", 0) + 1); prefs.edit().putLong("order", next).apply(); return next;
    }
    public UpdateWorker(@NonNull Context context, @NonNull WorkerParameters parameters) { super(context, parameters); }
    private static Constraints network() { return new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build(); }
    static void schedule(Context context) {
        AlertPrefs prefs = new AlertPrefs(context);
        if (prefs.token().isEmpty()) { cancel(context); return; }
        if (!prefs.enabled("updates")) { WorkManager.getInstance(context).cancelUniqueWork(PERIODIC); return; }
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(UpdateWorker.class, 6, TimeUnit.HOURS).addTag("native-periodic-trigger").setInitialDelay(6, TimeUnit.HOURS).setConstraints(network()).build());
        if (UpdateTiming.due(System.currentTimeMillis(), prefs.updateCheckedAt(), 3600000)) check(context);
    }
    static Operation check(Context context) { return check(context, false); }
    static Operation check(Context context, boolean retryPending) {
        if (new AlertPrefs(context).token().isEmpty()) return null;
        return WorkManager.getInstance(context).enqueueUniqueWork(CHECK, retryPending ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(UpdateWorker.class).addTag(UpdateTiming.ORDER + nextOrder(context)).setConstraints(network()).setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES).build());
    }
    static WorkInfo latest(List<WorkInfo> rows) {
        WorkInfo latest = null;
        for (WorkInfo row : rows) {
            if (latest == null || latest.getState().isFinished() && !row.getState().isFinished()
                || latest.getState().isFinished() == row.getState().isFinished() && UpdateTiming.compare(row.getTags(), latest.getTags()) > 0) latest = row;
        }
        return latest;
    }
    private void phase(String phase, String version) { setProgressAsync(new Data.Builder().putString("phase", phase).putString("version", version).build()); }
    static void cancel(Context context) { WorkManager manager = WorkManager.getInstance(context); manager.cancelUniqueWork(PERIODIC); manager.cancelUniqueWork(CHECK); }
    private void changed(Context context) { context.sendBroadcast(new Intent(ACTION).setPackage(context.getPackageName())); }
    private void notifyReady(Context context, AppUpdates.Release release) {
        if (!AlertNotifications.allowed(context)) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "앱 업데이트", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent click = PendingIntent.getActivity(context, 1, new Intent(context, MainActivity.class).putExtra("openUpdate", true)
            .setData(Uri.parse("blockscope-update://" + release.versionCode)), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        manager.notify("native-app-update", 1, new NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(context.getString(R.string.app_name) + " 업데이트").setContentText(release.versionName + " 설치 준비됨").setContentIntent(click).setAutoCancel(true).setOnlyAlertOnce(true).build());
    }
    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext(); AlertPrefs prefs = new AlertPrefs(context);
        if (prefs.token().isEmpty()) return Result.success();
        if (getTags().contains("native-periodic-trigger")) { if (prefs.enabled("updates")) check(context); return Result.success(); }
        String version = "";
        try {
            phase("checking", "");
            JSONObject result = new AlertApi(context).request("update", null, true);
            if (!result.optBoolean("available")) { prefs.updateChecked("unavailable", "", ""); changed(context); return Result.success(); }
            AppUpdates.Release release = new AppUpdates.Release(result);
            version = release.versionName;
            if (release.versionCode <= BuildConfig.VERSION_CODE) { prefs.readyUpdate(null); AppUpdates.clean(context, null); prefs.updateChecked("latest", "", version); changed(context); return Result.success(); }
            File ready = AppUpdates.file(context, release);
            boolean alreadyReady = AppUpdates.ready(context) != null && AppUpdates.ready(context).sha256.equals(release.sha256);
            if (!alreadyReady) {
                phase("downloading", version);
                File partial = new File(AppUpdates.directory(context), "download.part");
                new AlertApi(context).downloadUpdate(release, partial);
                phase("verifying", version);
                AppUpdates.verify(context, partial, release, BuildConfig.VERSION_CODE);
                if (ready.exists() && !ready.delete()) throw new Exception("native_update_download_failed");
                if (!partial.renameTo(ready)) throw new Exception("native_update_download_failed");
            }
            phase("verifying", version);
            AppUpdates.verify(context, ready, release, BuildConfig.VERSION_CODE);
            if (prefs.token().isEmpty() || isStopped()) { ready.delete(); return Result.success(); }
            prefs.readyUpdate(release.json); prefs.updateChecked("ready", "", version); AppUpdates.clean(context, ready);
            if (!alreadyReady) notifyReady(context, release);
            changed(context); return Result.success();
        } catch (Exception error) {
            boolean invalid = error instanceof org.json.JSONException || "native_update_verification_failed".equals(error.getMessage());
            prefs.updateChecked("error", invalid ? "native_update_verification_failed" : "native_unauthorized".equals(error.getMessage()) ? "native_unauthorized" : "native_update_download_failed", version);
            changed(context);
            if (invalid || "native_unauthorized".equals(error.getMessage()) || isStopped()) return Result.failure();
            return getRunAttemptCount() < 3 ? Result.retry() : Result.failure();
        }
    }
}
