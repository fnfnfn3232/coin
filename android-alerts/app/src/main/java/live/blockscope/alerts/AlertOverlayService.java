package live.blockscope.alerts;

import android.app.KeyguardManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.ContextThemeWrapper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;

public final class AlertOverlayService extends Service {
    private static final String CLOSE = "close", CHANNEL = "large-alert-window-v1";
    private static volatile boolean showing;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final ArrayList<AlertStore.Row> rows = new ArrayList<>();
    private WindowManager windows; private View window; private int index;
    private final Runnable dismiss = this::stopSelf;
    private final BroadcastReceiver screenOff = new BroadcastReceiver() { @Override public void onReceive(Context context, Intent intent) { stopSelf(); } };
    @Override public void onCreate() { super.onCreate(); ContextCompat.registerReceiver(this, screenOff, new IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED); }
    static boolean isShowing() { return showing; }
    static boolean permitted(Context context) {
        return new AlertPrefs(context).largePopupEnabled() && Settings.canDrawOverlays(context)
            && context.getSystemService(PowerManager.class).isInteractive() && !context.getSystemService(KeyguardManager.class).isKeyguardLocked();
    }
    static boolean request(Context context, String id, long expiresAt) {
        if (!permitted(context) || expiresAt <= System.currentTimeMillis()) return false;
        try { ContextCompat.startForegroundService(context, new Intent(context, AlertOverlayService.class).putExtra("id", id).putExtra("expiresAt", expiresAt)); return true; }
        catch (RuntimeException error) { return false; }
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || CLOSE.equals(intent.getAction()) || !permitted(this)) { stopSelf(); return START_NOT_STICKY; }
        long expires = intent.getLongExtra("expiresAt", 0);
        String id = intent.getStringExtra("id"); AlertStore.Row row;
        try (AlertStore store = new AlertStore(this)) { row = id == null ? null : store.find(id); }
        if (row == null || expires <= System.currentTimeMillis()) { stopSelf(); return START_NOT_STICKY; }
        try {
            NotificationManager manager = getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "큰 알림창 표시", NotificationManager.IMPORTANCE_LOW));
            PendingIntent close = PendingIntent.getService(this, 0, new Intent(this, AlertOverlayService.class).setAction(CLOSE), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            android.app.Notification ongoing = new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_notification)
                .setContentTitle("큰 알림창 표시 중").setContentText(getString(R.string.app_name)).setOngoing(true).setSilent(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).addAction(android.R.drawable.ic_menu_close_clear_cancel, "닫기", close).build();
            if (Build.VERSION.SDK_INT >= 34) startForeground(49, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE); else startForeground(49, ongoing);
            boolean duplicate = false; for (AlertStore.Row old : rows) if (old.id.equals(row.id)) duplicate = true;
            if (!duplicate) { rows.add(row); if (rows.size() > 10) rows.remove(0); }
            index = rows.size() - 1; showWindow();
            timer.removeCallbacks(dismiss); timer.postDelayed(dismiss, Math.min(180000, expires - System.currentTimeMillis()));
        } catch (RuntimeException error) { stopSelf(); }
        return START_NOT_STICKY;
    }
    private void showWindow() {
        if (!permitted(this) || rows.isEmpty()) { stopSelf(); return; }
        windows = getSystemService(WindowManager.class);
        if (window != null) { windows.removeView(window); window = null; showing = false; }
        Context context = new ContextThemeWrapper(this, R.style.Theme_Blockscope);
        AlertStore.Row row = rows.get(index);
        AlertDetailLayout content = new AlertDetailLayout(context, row, true, index, rows.size(), this::stopSelf,
            () -> { if (index > 0) { index--; showWindow(); } }, () -> { if (index < rows.size() - 1) { index++; showWindow(); } }, () -> openApp(row.id));
        android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
        int margin = Math.round(12 * metrics.density);
        int width = Math.max(1, metrics.widthPixels - margin * 2), height = Math.max(1, Math.round(metrics.heightPixels * 0.82f));
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(width, height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL, PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.CENTER; params.setTitle(getString(R.string.app_name) + " 큰 알림");
        windows.addView(content, params); window = content; showing = true;
    }
    private void openApp(String id) {
        try { startActivity(new Intent(this, MainActivity.class).putExtra("alertId", id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)); }
        catch (RuntimeException ignored) { /* The regular notification remains an explicit way to open the app. */ }
        stopSelf();
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration configuration) {
        super.onConfigurationChanged(configuration); if (window != null) { try { showWindow(); } catch (RuntimeException error) { stopSelf(); } }
    }
    @Override public void onTaskRemoved(Intent rootIntent) { stopSelf(); super.onTaskRemoved(rootIntent); }
    @Override public void onDestroy() {
        timer.removeCallbacksAndMessages(null); showing = false;
        try { unregisterReceiver(screenOff); } catch (RuntimeException ignored) { }
        if (window != null && windows != null) { try { windows.removeView(window); } catch (RuntimeException ignored) { } window = null; }
        stopForeground(STOP_FOREGROUND_REMOVE); super.onDestroy();
    }
}
