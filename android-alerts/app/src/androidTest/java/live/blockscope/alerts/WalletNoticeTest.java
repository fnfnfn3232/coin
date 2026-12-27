package live.blockscope.alerts;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class WalletNoticeTest {
    @Rule public GrantPermissionRule notifications = GrantPermissionRule.grant(Manifest.permission.POST_NOTIFICATIONS);
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    private AlertStore.Row row() { return new AlertStore.Row(UUID.randomUUID().toString(), "wallet", "[테스트] 업비트 즉시 입출금 중단 공지\n알파(AAA) · 업비트 내부시총 약 5.7억원\n화면 확인용 가상 예시 · 실제 중단 공지 아님", System.currentTimeMillis()); }
    @Test public void separateKindPreservesHistoryAndUsesItsOwnSubscriptionAndChannel() throws Exception {
        Context context = context(); AlertPrefs prefs = new AlertPrefs(context); prefs.clear();
        prefs.pair(new JSONObject().put("token", "synthetic-wallet-session").put("firebase", new JSONObject()));
        AlertNotifications.channels(context);
        AlertStore.Row row = row(); long expires = System.currentTimeMillis() + 60000; AtomicInteger calls = new AtomicInteger();
        try {
            prefs.enabled("listings", false); prefs.enabled("chains", false); prefs.enabled("wallets", true);
            assertTrue(AlertDelivery.accept(context, row, expires, false, (c, item, until) -> { calls.incrementAndGet(); assertEquals("wallet", item.kind); return "posted"; }, (c, id, overlay) -> {}));
            assertEquals(1, calls.get());
            assertFalse(AlertDelivery.accept(context, row, expires, false, (c, item, until) -> { fail("Duplicate wallet push"); return "posted"; }, (c, id, overlay) -> {}));
            try (AlertStore store = new AlertStore(context)) { assertEquals("wallet", store.find(row.id).kind); assertTrue(store.rows("wallet").stream().anyMatch(item -> row.id.equals(item.id))); }
            assertTrue(row.title().contains("입출금 중단")); assertFalse(row.title().contains("원화상장"));
            assertEquals(AlertNotifications.WALLETS, AlertKinds.channel("wallet"));
            assertEquals(NotificationManager.IMPORTANCE_HIGH, context.getSystemService(NotificationManager.class).getNotificationChannel(AlertNotifications.WALLETS).getImportance());
            prefs.enabled("wallets", false);
            AlertStore.Row disabled = row();
            AlertDelivery.accept(context, disabled, expires, false, (c, item, until) -> { fail("Disabled wallet alerts cannot display"); return "posted"; }, (c, id, overlay) -> {});
        } finally { prefs.clear(); }
    }
    @Test public void walletNotificationPostsWithoutMislabelingItAsAListingOrChainHalt() {
        Context context = context(); AlertPrefs prefs = new AlertPrefs(context); prefs.clear(); AlertNotifications.channels(context);
        AlertStore.Row row = row(); NotificationManager manager = context.getSystemService(NotificationManager.class);
        try {
            assertEquals("posted", AlertNotifications.show(context, row, System.currentTimeMillis() + 60000));
            android.service.notification.StatusBarNotification notification = null;
            long deadline = android.os.SystemClock.elapsedRealtime() + 4000;
            while (notification == null && android.os.SystemClock.elapsedRealtime() < deadline) {
                notification = java.util.Arrays.stream(manager.getActiveNotifications()).filter(item -> row.id.equals(item.getTag())).findFirst().orElse(null);
                if (notification == null) android.os.SystemClock.sleep(50);
            }
            assertNotNull(notification); assertEquals(AlertNotifications.WALLETS, notification.getNotification().getChannelId());
            assertTrue(notification.getNotification().extras.getCharSequence("android.title").toString().contains("입출금 중단"));
            assertTrue(new AlertPresentation(row.text).assets.isEmpty());
        } finally { manager.cancel(row.id, 0); prefs.clear(); }
    }
}
