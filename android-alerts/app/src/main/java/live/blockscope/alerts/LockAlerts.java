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
        AlertPrefs prefs = new AlertPrefs(context);
        if (!prefs.lockPopupEnabled() || !prefs.enabled("preview") || !systemAllowed(context) || !AlertNotifications.allowed(context)) return false;
        if (!"listing".equals(kind) && !"chain".equals(kind)) return false;
        if (!prefs.enabled("listing".equals(kind) ? "listings" : "chains")) return false;
        NotificationChannel channel = context.getSystemService(NotificationManager.class).getNotificationChannel("listing".equals(kind) ? AlertNotifications.LISTINGS : AlertNotifications.CHAINS);
        return channel != null && channel.getImportance() >= NotificationManager.IMPORTANCE_HIGH;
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
        if (!new AlertPrefs(context).lockPopupEnabled()) return "꺼짐";
        if (!new AlertPrefs(context).enabled("preview")) return "잠금 화면에 내용 표시를 켜 주세요.";
        if (!AlertNotifications.allowed(context)) return "휴대폰 알림 허용 필요";
        if (!systemAllowed(context)) return "전체화면 알림 권한 허용 필요";
        if (!new AlertPrefs(context).enabled("listings") || !new AlertPrefs(context).enabled("chains")) return "중지한 알림 유형은 전체화면에도 표시하지 않습니다.";
        if (!permitted(context, "listing") || !permitted(context, "chain")) return "상장·체인 알림 채널의 중요도 높음 확인 필요";
        return "허용됨 · 최종 화면 표시는 휴대폰 설정에 따릅니다.";
    }
    private LockAlerts() { }
}
