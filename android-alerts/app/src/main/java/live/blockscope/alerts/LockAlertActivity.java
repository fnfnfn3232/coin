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
    private final Runnable dismiss = this::finish;
    private AlertStore.Row row;
    private long expiresAt, deadline;
    private boolean receiverRegistered;
    private final BroadcastReceiver screenOff = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { finish(); }
    };
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (!read(getIntent())) { finish(); return; }
        deadline = state == null ? deadline : Math.min(deadline, state.getLong("deadline", deadline));
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        ContextCompat.registerReceiver(this, screenOff, new IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED);
        receiverRegistered = true;
        render();
    }
    private boolean read(Intent intent) {
        try {
            long expiry = intent.getLongExtra("expiresAt", 0);
            String id = intent.getStringExtra("alertId");
            if (id == null || expiry <= System.currentTimeMillis()) return false;
            AlertStore.Row next;
            try (AlertStore store = new AlertStore(this)) { next = store.find(id); }
            if (next == null || !LockAlerts.permitted(this, next.kind)) return false;
            long until = SystemClock.elapsedRealtime() + Math.min(60000, expiry - System.currentTimeMillis());
            if (row != null && row.id.equals(id)) until = Math.min(until, deadline);
            row = next; expiresAt = expiry; deadline = until; return true;
        } catch (RuntimeException error) { return false; }
    }
    private void render() {
        AlertDetailLayout content = new AlertDetailLayout(this, row, true, 0, 1, this::finish, () -> { }, () -> { }, this::openApp);
        content.setTag("lock-alert-window");
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom); return insets;
        });
        setContentView(content);
        timer.removeCallbacks(dismiss); timer.postDelayed(dismiss, Math.max(0, deadline - SystemClock.elapsedRealtime()));
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent); setIntent(intent);
        if (!read(intent)) { finish(); return; } render();
    }
    @Override protected void onResume() {
        super.onResume();
        if (row == null || expiresAt <= System.currentTimeMillis() || deadline <= SystemClock.elapsedRealtime() || !LockAlerts.permitted(this, row.kind)) finish();
    }
    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && row != null && !isFinishing() && expiresAt > System.currentTimeMillis()) new AlertPrefs(this).lockWindowActivated();
    }
    @Override protected void onSaveInstanceState(Bundle state) { state.putLong("deadline", deadline); super.onSaveInstanceState(state); }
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
