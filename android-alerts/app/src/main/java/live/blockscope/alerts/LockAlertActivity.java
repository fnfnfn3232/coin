package live.blockscope.alerts;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.WindowManager;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

/** A user-enabled public alert surface, never the authenticated app or an unlock bypass. */
public final class LockAlertActivity extends AppCompatActivity {
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final Runnable dismiss = this::closePopup;
    private AlertStore.Row row;
    private long expiresAt, deadline;
    private boolean receiverRegistered;
    private final BroadcastReceiver screenOff = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if ((BuildConfig.APPLICATION_ID + ".ALERT_RECEIVED").equals(intent.getAction())) {
                String id = intent.getStringExtra("alertId"); long expiry = intent.getLongExtra("expiresAt", 0);
                if (id == null || row != null && row.id.equals(id) || expiry <= System.currentTimeMillis()) return;
                Intent next = new Intent(getIntent()).putExtra("alertId", id).putExtra("expiresAt", expiry);
                if (read(next)) { setIntent(next); configureWindow(true); render(); }
                return;
            }
            if (PopupSession.ACTION.equals(intent.getAction())) { if (row != null && PopupSession.held(new AlertPrefs(context), row.id, System.currentTimeMillis()) && read(getIntent())) render(); else closePopup(); return; }
            if (new AlertPrefs(context).popupAutoClose()) closePopup();
            else if (Build.VERSION.SDK_INT >= 27) setTurnScreenOn(false);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
    };
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        boolean retained = PopupSession.held(new AlertPrefs(this), getIntent().getStringExtra("alertId"), System.currentTimeMillis());
        if (!read(getIntent())) { finish(); return; }
        if (state != null && new AlertPrefs(this).popupAutoClose()) deadline = Math.min(deadline, state.getLong("deadline", deadline));
        configureWindow(state == null && !retained);
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF); filter.addAction(PopupSession.ACTION);
        filter.addAction(BuildConfig.APPLICATION_ID + ".ALERT_RECEIVED");
        ContextCompat.registerReceiver(this, screenOff, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        receiverRegistered = true;
        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) { @Override public void handleOnBackPressed() { closePopup(); } });
        render();
    }
    private void configureWindow(boolean wake) {
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(wake); }
        else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
            if (wake) getWindow().addFlags(WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
    }
    private boolean read(Intent intent) {
        try {
            long expiry = intent.getLongExtra("expiresAt", 0);
            String id = intent.getStringExtra("alertId");
            if (id == null || expiry <= System.currentTimeMillis() && !PopupSession.held(new AlertPrefs(this), id, System.currentTimeMillis())) return false;
            AlertStore.Row next;
            try (AlertStore store = new AlertStore(this)) { next = store.find(id); }
            if (next == null || !LockAlerts.permitted(this, next.kind)) return false;
            long wallUntil = PopupSession.remember(this, id, expiry, 60000);
            long until = wallUntil == 0 ? Long.MAX_VALUE : SystemClock.elapsedRealtime() + Math.max(0, wallUntil - System.currentTimeMillis());
            row = next; expiresAt = expiry; deadline = until; return true;
        } catch (RuntimeException error) { return false; }
    }
    private void render() {
        AlertDetailLayout content = new AlertDetailLayout(this, row, true, 0, 1, this::closePopup, () -> { }, () -> { }, this::openApp, this::leavePopup);
        content.setTag("lock-alert-window");
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom); return insets;
        });
        setContentView(content);
        timer.removeCallbacks(dismiss); if (deadline != Long.MAX_VALUE) timer.postDelayed(dismiss, Math.max(0, deadline - SystemClock.elapsedRealtime()));
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent); setIntent(intent);
        boolean fresh = (row == null || !row.id.equals(intent.getStringExtra("alertId"))) && intent.getLongExtra("expiresAt", 0) > System.currentTimeMillis();
        if (!read(intent)) { finish(); return; } if (fresh) configureWindow(true); render();
    }
    @Override protected void onResume() {
        super.onResume();
        if (row == null || deadline <= SystemClock.elapsedRealtime() || !LockAlerts.permitted(this, row.kind)) closePopup();
    }
    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && row != null && !isFinishing() && deadline > SystemClock.elapsedRealtime()) new AlertPrefs(this).lockWindowActivated();
    }
    @Override protected void onSaveInstanceState(Bundle state) { state.putLong("deadline", deadline); super.onSaveInstanceState(state); }
    private void closePopup() { if (row != null) new AlertPrefs(this).forgetPopup(row.id); finish(); }
    private void leavePopup() {
        int mode = new AlertPrefs(this).popupMode();
        if (mode == PopupSession.CLOSE) closePopup();
        else { if (mode == PopupSession.PIN && row != null) AlertOverlayService.requestRetained(this, row.id); finish(); }
    }
    private void openApp() {
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        if (keyguard.isKeyguardLocked()) {
            keyguard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() { if (!isFinishing() && !isDestroyed()) openUnlocked(); }
            });
        } else openUnlocked();
    }
    private void openUnlocked() {
        startActivity(new Intent(this, MainActivity.class).putExtra("alertId", row.id).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)); finish();
    }
    @Override protected void onDestroy() {
        timer.removeCallbacksAndMessages(null);
        if (receiverRegistered) unregisterReceiver(screenOff);
        super.onDestroy();
    }
}
