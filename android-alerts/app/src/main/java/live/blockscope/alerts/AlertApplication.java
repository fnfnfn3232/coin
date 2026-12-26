package live.blockscope.alerts;

import android.app.Application;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.FirebaseMessaging;
import org.json.JSONObject;

public final class AlertApplication extends Application {
    @Override public void onCreate() {
        super.onCreate();
        AppInstaller.reconcile(this);
        AlertNotifications.channels(this);
        DisplayHealth.check(this);
        DisplayHealthWorker.schedule(this);
        initializeFirebase();
        RegistrationWorker.reconcile(this);
        if (!new AlertPrefs(this).token().isEmpty()) { DeliveryWorker.reconcile(this); RecoveryWorker.schedule(this); }
    }
    public synchronized boolean initializeFirebase() {
        try {
            JSONObject config = new AlertPrefs(this).firebase();
            if (config == null) return false;
            if (!FirebaseApp.getApps(this).isEmpty() && !FirebaseApp.getInstance().getOptions().getApplicationId().equals(config.getString("appId"))) {
                FirebaseMessaging.getInstance().setAutoInitEnabled(false); FirebaseApp.getInstance().delete();
            }
            if (FirebaseApp.getApps(this).isEmpty()) FirebaseApp.initializeApp(this, new FirebaseOptions.Builder()
                .setApplicationId(config.getString("appId")).setApiKey(config.getString("apiKey"))
                .setProjectId(config.getString("projectId")).setGcmSenderId(config.getString("senderId")).build());
            FirebaseMessaging.getInstance().setAutoInitEnabled(true);
            return true;
        } catch (Exception ignored) { return false; }
    }
}
