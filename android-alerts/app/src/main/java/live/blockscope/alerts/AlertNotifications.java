package live.blockscope.alerts;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.graphics.Typeface;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

final class AlertNotifications {
    static final String LISTINGS = "upbit-listings-v1", CHAINS = "chain-stops-v1", WALLETS = "upbit-wallet-stops-v1";
    static void channels(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (String id : new String[]{LISTINGS, CHAINS, WALLETS}) {
            NotificationChannel channel = new NotificationChannel(id, id.equals(LISTINGS) ? "업비트 원화 상장" : id.equals(WALLETS) ? "업비트 즉시 입출금 중단" : "체인 중단 감지", NotificationManager.IMPORTANCE_HIGH);
            channel.enableVibration(true); channel.setVibrationPattern(new long[]{0, 250, 120, 250});
            channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }
    }
    static boolean allowed(Context context) {
        return (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
            && context.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }
    static String blockedReason(Context context, String kind, long expiresAt) {
        if (expiresAt <= System.currentTimeMillis()) return "expired";
        if (!allowed(context)) return "permission_blocked";
        return channelBlocked(context, AlertKinds.channel(kind)) ? "channel_blocked" : "";
    }
    static boolean channelBlocked(Context context, String id) {
        NotificationChannel channel = context.getSystemService(NotificationManager.class).getNotificationChannel(id);
        return channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }
    static String outcomeText(String result) {
        if ("posted".equals(result)) return "안드로이드에 알림 게시됨 · 화면 노출 여부와는 다릅니다.";
        if ("permission_blocked".equals(result)) return "앱 알림 권한 또는 전체 알림이 꺼져 있습니다.";
        if ("channel_blocked".equals(result)) return "해당 알림 채널이 꺼져 있습니다.";
        if ("expired".equals(result)) return "유효 시간이 지난 알림은 게시하지 않았습니다.";
        if ("failed".equals(result)) return "안드로이드에 알림을 게시하지 못했습니다.";
        return "아직 게시 기록이 없습니다.";
    }
    static String show(Context context, AlertStore.Row row, long expiresAt) {
        try {
        String blocked = blockedReason(context, row.kind, expiresAt);
        if (!blocked.isEmpty()) return blocked;
        Intent intent = new Intent(context, MainActivity.class).putExtra("alertId", row.id).setData(Uri.parse("blockscope-alert://" + row.id));
        PendingIntent click = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean preview = new AlertPrefs(context).enabled("preview");
        AlertPresentation presentation = new AlertPresentation(row.text);
        SpannableString expanded = new SpannableString(row.text);
        for (AlertPresentation.Asset asset : presentation.assets) {
            emphasize(expanded, asset.pairStart, asset.pairEnd, 1.3f);
            emphasize(expanded, asset.capStart, asset.capEnd, 1.2f);
            emphasize(expanded, asset.exchangesStart, asset.exchangesEnd, 1.1f);
        }
        String title = presentation.assets.isEmpty() ? row.title() : presentation.primaryTitle();
        NotificationCompat.Builder hidden = new NotificationCompat.Builder(context, AlertKinds.channel(row.kind))
            .setSmallIcon(R.drawable.ic_notification).setContentTitle(row.title()).setContentText("새 알림이 도착했습니다.");
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, AlertKinds.channel(row.kind))
            .setSmallIcon(R.drawable.ic_notification).setContentTitle(title).setContentText(presentation.primarySummary()).setSubText(row.title())
            .setStyle(new NotificationCompat.BigTextStyle().setBigContentTitle(title).bigText(expanded)).setWhen(row.at).setShowWhen(true)
            .setColor(ContextCompat.getColor(context, row.isTest() ? R.color.test_ink : row.kind.equals("listing") ? R.color.live_ink : R.color.danger))
            .setPriority(NotificationCompat.PRIORITY_HIGH).setCategory(NotificationCompat.CATEGORY_EVENT)
            .setVisibility(preview ? NotificationCompat.VISIBILITY_PUBLIC : NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden.build()).setContentIntent(click).addAction(android.R.drawable.ic_menu_view, "크게 보기", click).setAutoCancel(true).setOnlyAlertOnce(true)
            .setTimeoutAfter(expiresAt - System.currentTimeMillis());
        PendingIntent fullScreen = LockAlerts.fullScreen(context, row, expiresAt);
        if (fullScreen != null) notification.setFullScreenIntent(fullScreen, true);
        context.getSystemService(NotificationManager.class).notify(row.id, 0, notification.build());
        try { new AlertPrefs(context).fullScreenAttempt(LockAlerts.decision(context, row.kind, expiresAt, fullScreen != null)); }
        catch (RuntimeException ignored) { /* Optional diagnostics cannot change a successful notification post into a retry. */ }
        return "posted";
        } catch (RuntimeException error) { return "failed"; }
        finally { DisplayHealth.check(context); }
    }
    private static void emphasize(SpannableString text, int start, int end, float scale) {
        text.setSpan(new StyleSpan(Typeface.BOLD), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        text.setSpan(new RelativeSizeSpan(scale), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
    }
}
