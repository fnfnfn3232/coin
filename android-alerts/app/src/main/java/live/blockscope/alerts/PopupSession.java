package live.blockscope.alerts;

import android.content.Context;
import android.content.Intent;

final class PopupSession {
    static final int CLOSE = 0, RETURN = 1, PIN = 2;
    static final String ACTION = BuildConfig.APPLICATION_ID + ".POPUP_POLICY";
    static final String[] LABELS = {"전환 시 끝내기", "복귀하면 이어보기", "다른 화면 위에 유지"};
    static boolean held(AlertPrefs prefs, String id, long now) {
        return id != null && !id.isEmpty() && id.equals(prefs.popupId()) && (prefs.popupUntil() == 0 || prefs.popupUntil() > now);
    }
    static long remember(Context context, String id, long expiry, long cap) {
        AlertPrefs prefs = new AlertPrefs(context); long now = System.currentTimeMillis();
        boolean existing = held(prefs, id, now);
        long until = !prefs.popupAutoClose() ? 0 : existing && prefs.popupUntil() > 0 ? Math.min(prefs.popupUntil(), now + cap)
            : now + Math.max(1, existing ? cap : Math.min(cap, Math.max(1, expiry - now)));
        prefs.rememberPopup(id, until); return until;
    }
    static boolean retainOnInterruption(AlertPrefs prefs) { return !prefs.popupAutoClose() || prefs.popupMode() != CLOSE; }
    static void apply(Context context, int mode, boolean autoClose) {
        AlertPrefs prefs = new AlertPrefs(context);
        prefs.popupPolicy(mode, autoClose);
        if (!prefs.popupId().isEmpty()) prefs.rememberPopup(prefs.popupId(), autoClose ? System.currentTimeMillis() + 180000 : 0);
        context.sendBroadcast(new Intent(ACTION).setPackage(context.getPackageName()));
    }
    static void clear(Context context) {
        AlertPrefs prefs = new AlertPrefs(context); prefs.forgetPopup(prefs.popupId());
        context.stopService(new Intent(context, AlertOverlayService.class));
        context.sendBroadcast(new Intent(ACTION).setPackage(context.getPackageName()));
    }
    private PopupSession() { }
}
