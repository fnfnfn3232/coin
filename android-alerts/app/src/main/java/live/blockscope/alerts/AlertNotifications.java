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
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

final class AlertNotifications {
    static final String LISTINGS = "upbit-listings-v1", CHAINS = "chain-stops-v1";
    static void channels(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (String id : new String[]{LISTINGS, CHAINS}) {
            NotificationChannel channel = new NotificationChannel(id, id.equals(LISTINGS) ? "업비트 원화 상장" : "체인 중단 감지", NotificationManager.IMPORTANCE_HIGH);
            channel.enableVibration(true); channel.setVibrationPattern(new long[]{0, 250, 120, 250});
            channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }
    }
    static boolean allowed(Context context) {
        return (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
            && context.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }
    static void show(Context context, AlertStore.Row row, long expiresAt) {
        if (!allowed(context) || expiresAt <= System.currentTimeMillis()) return;
        Intent intent = new Intent(context, MainActivity.class).putExtra("alertId", row.id).setData(Uri.parse("blockscope-alert://" + row.id));
        PendingIntent click = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean preview = new AlertPrefs(context).enabled("preview");
        NotificationCompat.Builder hidden = new NotificationCompat.Builder(context, row.kind.equals("listing") ? LISTINGS : CHAINS)
            .setSmallIcon(R.drawable.ic_notification).setContentTitle(row.title()).setContentText("새 알림이 도착했습니다.");
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, row.kind.equals("listing") ? LISTINGS : CHAINS)
            .setSmallIcon(R.drawable.ic_notification).setContentTitle(row.title()).setContentText(row.text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(row.text)).setWhen(row.at).setShowWhen(true)
            .setColor(ContextCompat.getColor(context, row.kind.equals("listing") ? R.color.accent : R.color.danger))
            .setPriority(NotificationCompat.PRIORITY_HIGH).setCategory(NotificationCompat.CATEGORY_EVENT)
            .setVisibility(preview ? NotificationCompat.VISIBILITY_PUBLIC : NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden.build()).setContentIntent(click).setAutoCancel(true).setOnlyAlertOnce(true)
            .setTimeoutAfter(expiresAt - System.currentTimeMillis());
        context.getSystemService(NotificationManager.class).notify(row.id, 0, notification.build());
    }
}
