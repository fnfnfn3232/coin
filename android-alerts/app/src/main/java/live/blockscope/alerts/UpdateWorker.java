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
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.File;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

public final class UpdateWorker extends Worker {
    static final String ACTION = BuildConfig.APPLICATION_ID + ".UPDATE_STATE";
    private static final String CHECK = "native-app-update-check", PERIODIC = "native-app-update-periodic", CHANNEL = "app-updates-v1";
    public UpdateWorker(@NonNull Context context, @NonNull WorkerParameters parameters) { super(context, parameters); }
    private static Constraints network() { return new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build(); }
    static void schedule(Context context) {
        AlertPrefs prefs = new AlertPrefs(context);
        if (prefs.token().isEmpty() || !prefs.enabled("updates")) { cancel(context); return; }
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(UpdateWorker.class, 6, TimeUnit.HOURS).addTag("native-periodic-trigger").setInitialDelay(6, TimeUnit.HOURS).setConstraints(network()).build());
        if (System.currentTimeMillis() - prefs.updateCheckedAt() >= 3600000) check(context);
    }
    static void check(Context context) {
        if (new AlertPrefs(context).token().isEmpty()) return;
        WorkManager.getInstance(context).enqueueUniqueWork(CHECK, ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(UpdateWorker.class).setConstraints(network()).setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES).build());
    }
    static void cancel(Context context) { WorkManager manager = WorkManager.getInstance(context); manager.cancelUniqueWork(PERIODIC); manager.cancelUniqueWork(CHECK); }
    private void changed(Context context) { context.sendBroadcast(new Intent(ACTION).setPackage(context.getPackageName())); }
    private void notifyReady(Context context, AppUpdates.Release release) {
        if (!AlertNotifications.allowed(context)) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "앱 업데이트", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent click = PendingIntent.getActivity(context, 1, new Intent(context, MainActivity.class).putExtra("openUpdate", true)
            .setData(Uri.parse("blockscope-update://" + release.versionCode)), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        manager.notify("native-app-update", 1, new NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("코인서버감시 업데이트").setContentText(release.versionName + " 설치 준비됨").setContentIntent(click).setAutoCancel(true).setOnlyAlertOnce(true).build());
    }
    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext(); AlertPrefs prefs = new AlertPrefs(context);
        if (prefs.token().isEmpty()) return Result.success();
        if (getTags().contains("native-periodic-trigger")) { if (prefs.enabled("updates")) check(context); return Result.success(); }
        try {
            JSONObject result = new AlertApi(context).request("update", null, true);
            if (!result.optBoolean("available")) { prefs.updateChecked(""); changed(context); return Result.success(); }
            AppUpdates.Release release = new AppUpdates.Release(result);
            if (release.versionCode <= BuildConfig.VERSION_CODE) { prefs.readyUpdate(null); AppUpdates.clean(context, null); prefs.updateChecked(""); changed(context); return Result.success(); }
            File ready = AppUpdates.file(context, release);
            boolean alreadyReady = AppUpdates.ready(context) != null && AppUpdates.ready(context).sha256.equals(release.sha256);
            if (!alreadyReady) {
                File partial = new File(AppUpdates.directory(context), "download.part");
                new AlertApi(context).downloadUpdate(release, partial);
                AppUpdates.verify(context, partial, release, BuildConfig.VERSION_CODE);
                if (ready.exists() && !ready.delete()) throw new Exception("native_update_download_failed");
                if (!partial.renameTo(ready)) throw new Exception("native_update_download_failed");
            }
            AppUpdates.verify(context, ready, release, BuildConfig.VERSION_CODE);
            if (prefs.token().isEmpty() || isStopped()) { ready.delete(); return Result.success(); }
            prefs.readyUpdate(release.json); prefs.updateChecked(""); AppUpdates.clean(context, ready);
            if (!alreadyReady) notifyReady(context, release);
            changed(context); return Result.success();
        } catch (Exception error) {
            boolean invalid = error instanceof org.json.JSONException || "native_update_verification_failed".equals(error.getMessage());
            prefs.updateChecked(invalid ? "native_update_verification_failed" : "native_update_download_failed");
            changed(context);
            if (invalid || "native_unauthorized".equals(error.getMessage()) || isStopped()) return Result.failure();
            return getRunAttemptCount() < 3 ? Result.retry() : Result.failure();
        }
    }
}
