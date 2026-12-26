package live.blockscope.alerts;

import android.app.KeyguardManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;

final class LockAlerts {
    static boolean systemAllowed(Context context) {
        try { return Build.VERSION.SDK_INT < 34 || context.getSystemService(NotificationManager.class).canUseFullScreenIntent(); }
        catch (RuntimeException error) { return false; }
    }
    static boolean permitted(Context context, String kind) {
        return blocked(context, kind).isEmpty();
    }
    static String blocked(Context context, String kind) {
        AlertPrefs prefs = new AlertPrefs(context);
        if (!prefs.lockPopupEnabled()) return "잠금화면 큰 알림 꺼짐";
        if (!prefs.enabled("preview")) return "잠금화면 내용 표시 꺼짐";
        if (!systemAllowed(context)) return "전체화면 알림 권한 허용 필요";
        if (!AlertNotifications.allowed(context)) return "휴대폰 알림 허용 필요";
        if (!"listing".equals(kind) && !"chain".equals(kind)) return "지원하지 않는 알림 유형";
        if (!prefs.enabled("listing".equals(kind) ? "listings" : "chains")) return "이 유형의 알림 수신 꺼짐";
        NotificationChannel channel = context.getSystemService(NotificationManager.class).getNotificationChannel("listing".equals(kind) ? AlertNotifications.LISTINGS : AlertNotifications.CHAINS);
        return channel != null && channel.getImportance() >= NotificationManager.IMPORTANCE_HIGH ? "" : "알림 채널 중요도 높음 확인 필요";
    }
    static Intent intent(Context context, String id, long expiresAt) {
        return new Intent(context, LockAlertActivity.class).setData(Uri.parse("blockscope-lock://" + id))
            .putExtra("alertId", id).putExtra("expiresAt", expiresAt)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    }
    static PendingIntent fullScreen(Context context, AlertStore.Row row, long expiresAt) {
        try {
        if (expiresAt <= System.currentTimeMillis() || !permitted(context, row.kind)) return null;
        boolean interactive = context.getSystemService(PowerManager.class).isInteractive();
        boolean locked = context.getSystemService(KeyguardManager.class).isKeyguardLocked();
        if (interactive && !locked) return null;
        return PendingIntent.getActivity(context, 0, intent(context, row.id, expiresAt), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        } catch (RuntimeException error) { return null; }
    }
    static String status(Context context) {
        return "원화상장: " + status(context, "listing") + "\n체인: " + status(context, "chain");
    }
    static String status(Context context, String kind) { String reason = blocked(context, kind); return reason.isEmpty() ? "요청 가능 · 실제 창 활성화는 별도 확인" : reason; }
    static String decision(Context context, String kind, long expiresAt, boolean attached) {
        if (expiresAt <= System.currentTimeMillis()) return "알림 유효시간 지남";
        String reason = blocked(context, kind); if (!reason.isEmpty()) return reason;
        if (attached) return "전체화면 요청 포함 · 창 활성화 확인과는 다릅니다.";
        boolean interactive = context.getSystemService(PowerManager.class).isInteractive();
        boolean locked = context.getSystemService(KeyguardManager.class).isKeyguardLocked();
        return "전체화면 요청 없음 · 시스템 화면 활성=" + interactive + ", 잠금=" + locked;
    }
    private LockAlerts() { }
}
