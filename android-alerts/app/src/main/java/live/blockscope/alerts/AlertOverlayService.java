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
import android.view.MotionEvent;
import android.widget.FrameLayout;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;

public final class AlertOverlayService extends Service {
    private static final String CLOSE = "close", CHANNEL = "large-alert-window-v1";
    private static volatile boolean showing;
    private static volatile String heldId = "";
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final ArrayList<AlertStore.Row> rows = new ArrayList<>();
    private WindowManager windows; private View window; private int index; private long expiresAt;
    private final Runnable dismiss = this::closePopup;
    private final BroadcastReceiver unlocked = new BroadcastReceiver() { @Override public void onReceive(Context context, Intent intent) { screenOff.onReceive(context, intent); } };
    private final BroadcastReceiver screenOff = new BroadcastReceiver() { @Override public void onReceive(Context context, Intent intent) {
        AlertPrefs prefs = new AlertPrefs(context);
        if (PopupSession.ACTION.equals(intent.getAction()) || Intent.ACTION_USER_PRESENT.equals(intent.getAction())) {
            if (rows.isEmpty() || !PopupSession.held(prefs, rows.get(index).id, System.currentTimeMillis())) { stopSelf(); return; }
            try { showWindow(); } catch (RuntimeException error) { stopSelf(); } return;
        }
        if (prefs.popupMode() == PopupSession.PIN && !rows.isEmpty() && PopupSession.held(prefs, rows.get(index).id, System.currentTimeMillis())) { hideWindow(); return; }
        if (!PopupSession.retainOnInterruption(new AlertPrefs(context))) forget();
        stopSelf();
    } };
    @Override public void onCreate() {
        super.onCreate();
        // Fulfil the foreground-start contract before a close, expiry or permission change can stop us.
        promote();
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF); filter.addAction(PopupSession.ACTION);
        ContextCompat.registerReceiver(this, screenOff, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        // USER_PRESENT is system-protected, but its sender can be a separate privileged UID.
        ContextCompat.registerReceiver(this, unlocked, new IntentFilter(Intent.ACTION_USER_PRESENT), ContextCompat.RECEIVER_EXPORTED);
    }
    static boolean isShowing() { return showing; }
    static boolean holds(String id) { return id != null && !id.isEmpty() && id.equals(heldId); }
    static boolean permitted(Context context) {
        return new AlertPrefs(context).largePopupEnabled() && Settings.canDrawOverlays(context)
            && context.getSystemService(PowerManager.class).isInteractive() && !context.getSystemService(KeyguardManager.class).isKeyguardLocked();
    }
    static boolean request(Context context, String id, long expiresAt) {
        if (!permitted(context) || expiresAt <= System.currentTimeMillis()) return false;
        try { ContextCompat.startForegroundService(context, new Intent(context, AlertOverlayService.class).putExtra("id", id).putExtra("expiresAt", expiresAt)); return true; }
        catch (RuntimeException error) { return false; }
    }
    static boolean requestRetained(Context context, String id) {
        if (!permitted(context) || !PopupSession.held(new AlertPrefs(context), id, System.currentTimeMillis())) return false;
        try { ContextCompat.startForegroundService(context, new Intent(context, AlertOverlayService.class).putExtra("id", id).putExtra("retained", true)); return true; }
        catch (RuntimeException error) { return false; }
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || CLOSE.equals(intent.getAction()) || !permitted(this)) { if (intent != null && CLOSE.equals(intent.getAction())) forget(); stopSelf(); return START_NOT_STICKY; }
        long expires = intent.getLongExtra("expiresAt", 0);
        String id = intent.getStringExtra("id"); AlertStore.Row row;
        try (AlertStore store = new AlertStore(this)) { row = id == null ? null : store.find(id); }
        AlertPrefs prefs = new AlertPrefs(this);
        boolean retained = intent.getBooleanExtra("retained", false) && PopupSession.held(prefs, id, System.currentTimeMillis());
        if (row == null || !prefs.enabled(AlertKinds.subscription(row.kind)) || !retained && expires <= System.currentTimeMillis()) { stopSelf(); return START_NOT_STICKY; }
        expiresAt = retained ? prefs.popupUntil() : expires;
        try {
            boolean duplicate = false; for (AlertStore.Row old : rows) if (old.id.equals(row.id)) duplicate = true;
            if (!duplicate) { rows.add(row); if (rows.size() > 10) rows.remove(0); }
            index = rows.size() - 1; showWindow();
        } catch (RuntimeException error) { stopSelf(); }
        return START_NOT_STICKY;
    }
    private void promote() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "큰 알림창 표시", NotificationManager.IMPORTANCE_LOW));
        PendingIntent close = PendingIntent.getService(this, 0, new Intent(this, AlertOverlayService.class).setAction(CLOSE), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        android.app.Notification ongoing = new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("큰 알림창 표시 중").setContentText(getString(R.string.app_name)).setOngoing(true).setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).addAction(android.R.drawable.ic_menu_close_clear_cancel, "닫기", close).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(49, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE); else startForeground(49, ongoing);
    }
    private void showWindow() {
        if (!permitted(this) || rows.isEmpty()) { stopSelf(); return; }
        windows = getSystemService(WindowManager.class);
        if (window != null) { windows.removeView(window); window = null; showing = false; }
        Context context = new ContextThemeWrapper(this, R.style.Theme_Blockscope);
        AlertStore.Row row = rows.get(index);
        heldId = row.id;
        AlertDetailLayout content = new AlertDetailLayout(context, row, true, index, rows.size(), this::closePopup,
            () -> { if (index > 0) { index--; showWindow(); } }, () -> { if (index < rows.size() - 1) { index++; showWindow(); } }, () -> openApp(row.id), this::externalOpened);
        android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
        int margin = Math.round(12 * metrics.density);
        int width = Math.max(1, metrics.widthPixels - margin * 2), height = Math.max(1, Math.round(metrics.heightPixels * 0.82f));
        boolean pinned = new AlertPrefs(this).popupMode() == PopupSession.PIN;
        View surface = content;
        if (pinned) {
            FrameLayout scrim = new FrameLayout(context); scrim.setBackgroundColor(0x66000000); scrim.setClickable(true);
            scrim.addView(content, new FrameLayout.LayoutParams(width, height, Gravity.CENTER)); surface = scrim;
        } else content.setOnTouchListener((view, event) -> { if (event.getAction() == MotionEvent.ACTION_OUTSIDE) { externalOpened(); return true; } return false; });
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(pinned ? -1 : width, pinned ? -1 : height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH, PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.CENTER; params.setTitle(getString(R.string.app_name) + " 큰 알림");
        windows.addView(surface, params); window = surface; showing = true;
        long until = PopupSession.remember(this, row.id, expiresAt, 180000);
        timer.removeCallbacks(dismiss); if (until > 0) timer.postDelayed(dismiss, Math.max(0, until - System.currentTimeMillis()));
    }
    private void forget() { AlertPrefs prefs = new AlertPrefs(this); prefs.forgetPopup(rows.isEmpty() ? prefs.popupId() : rows.get(index).id); }
    private void hideWindow() {
        if (window != null && windows != null) { try { windows.removeView(window); } catch (RuntimeException ignored) { } window = null; }
        showing = false;
    }
    private void closePopup() { forget(); stopSelf(); }
    private void externalOpened() {
        int mode = new AlertPrefs(this).popupMode();
        if (mode == PopupSession.CLOSE) closePopup(); else if (mode == PopupSession.RETURN) stopSelf();
    }
    private void openApp(String id) {
        try { startActivity(new Intent(this, MainActivity.class).putExtra("alertId", id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)); }
        catch (RuntimeException ignored) { /* The regular notification remains an explicit way to open the app. */ }
        stopSelf();
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration configuration) {
        super.onConfigurationChanged(configuration); if (window != null) { try { showWindow(); } catch (RuntimeException error) { stopSelf(); } }
    }
    @Override public void onTaskRemoved(Intent rootIntent) { if (!PopupSession.retainOnInterruption(new AlertPrefs(this))) forget(); stopSelf(); super.onTaskRemoved(rootIntent); }
    @Override public void onDestroy() {
        timer.removeCallbacksAndMessages(null); showing = false; heldId = "";
        try { unregisterReceiver(screenOff); } catch (RuntimeException ignored) { }
        try { unregisterReceiver(unlocked); } catch (RuntimeException ignored) { }
        hideWindow();
        stopForeground(STOP_FOREGROUND_REMOVE); super.onDestroy();
    }
}
