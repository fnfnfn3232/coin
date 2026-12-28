package live.blockscope.alerts;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.IntentFilter;
import android.text.Spanned;
import android.text.style.ClickableSpan;
import android.widget.TextView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class ExchangeTradeRoutingTest {
    private static final class CapturingContext extends ContextWrapper {
        final List<Intent> attempts = new ArrayList<>();
        int failures;
        CapturingContext(Context base, int failures) { super(base); this.failures = failures; }
        @Override public void startActivity(Intent intent) {
            attempts.add(new Intent(intent));
            if (failures-- > 0) throw new ActivityNotFoundException("Synthetic unavailable exchange app");
        }
    }
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    @Test public void allLaunchAttemptsRemainBoundToTheSelectedExchangeApp() {
        for (ExchangeTradeLinks.Target target : ExchangeTradeLinks.targets("DIA", "바이낸스(USDT) · 게이트아이오(USDT)")) {
            CapturingContext captured = new CapturingContext(context(), target.routes.size() - 1);
            assertTrue(ExchangeTradeLinks.launch(captured, target)); assertEquals(target.routes.size(), captured.attempts.size());
            for (Intent attempt : captured.attempts) {
                assertEquals(target.packageName, attempt.getPackage()); assertEquals(Intent.ACTION_VIEW, attempt.getAction());
                assertTrue(attempt.getCategories().contains(Intent.CATEGORY_BROWSABLE));
                if (target.packageName.equals("com.binance.dev")) {
                    assertEquals("bnc", attempt.getData().getScheme()); assertEquals("app.binance.com", attempt.getData().getHost());
                    assertEquals("/trade/trade", attempt.getData().getPath()); assertEquals("spot", attempt.getData().getQueryParameter("at"));
                    assertEquals("diausdt", attempt.getData().getQueryParameter("symbol"));
                    assertEquals(java.util.Set.of("at", "symbol"), attempt.getData().getQueryParameterNames());
                } else {
                    assertEquals("https", attempt.getData().getScheme());
                    assertTrue(java.util.Set.of("gate.com", "gate.io").contains(attempt.getData().getHost()));
                    assertEquals("/trade/DIA_USDT", attempt.getData().getPath()); assertNull(attempt.getData().getQuery());
                }
                assertNotEquals(0, attempt.getFlags() & Intent.FLAG_ACTIVITY_NEW_TASK);
                assertNull(attempt.getExtras()); assertNull(attempt.getSelector()); assertNull(attempt.getClipData());
            }
        }
    }
    @Test public void gateRoutesMatchTheOfficialAndroidManifestAndRejectTheOldWwwHosts() throws Exception {
        IntentFilter official = new IntentFilter(Intent.ACTION_VIEW);
        official.addCategory(Intent.CATEGORY_DEFAULT); official.addCategory(Intent.CATEGORY_BROWSABLE);
        official.addDataScheme("https"); official.addDataAuthority("gate.com", null); official.addDataAuthority("gate.io", null);
        ExchangeTradeLinks.Target target = ExchangeTradeLinks.targets("GUN", "게이트아이오(USDT)").get(0);
        for (String route : target.routes) {
            android.net.Uri uri = ExchangeTradeLinks.intent(target, route).getData();
            assertTrue("Registered Gate app-link hosts must match the generated market URL", official.matchData(null, uri.getScheme(), uri) >= 0);
        }
        for (String host : new String[]{"www.gate.com", "www.gate.io"}) {
            android.net.Uri old = android.net.Uri.parse("https://" + host + "/trade/GUN_USDT");
            assertTrue("Regression: prefixing www makes the installed-app intent unresolvable", official.matchData(null, "https", old) < 0);
        }
    }
    @Test public void symbolsAndListingLabelsCannotCreateOrdersOrArbitraryAppLinks() {
        for (String symbol : new String[]{"BTC/USDT", "DIA?side=BUY", "BTC#x", "../BTC", "", "\u0130"})
            assertTrue(ExchangeTradeLinks.targets(symbol, "바이낸스(USDT) · 게이트아이오(USDT)").isEmpty());
        assertTrue(ExchangeTradeLinks.targets("DIA", "바이낸스(선물) · 게이트아이오(BTC)").isEmpty());
        assertTrue(ExchangeTradeLinks.targets("DIA", "코인베이스(USD)").isEmpty());
        ExchangeTradeLinks.Target target = ExchangeTradeLinks.targets("1000WHY", "바이낸스(USDT)").get(0);
        assertEquals("1000whyusdt", ExchangeTradeLinks.intent(target, target.routes.get(0)).getData().getQueryParameter("symbol"));
        assertThrows(IllegalArgumentException.class, () -> ExchangeTradeLinks.intent(target, "bnc://app.binance.com/trade/trade?at=futures&symbol=diausdt"));
        assertThrows(IllegalArgumentException.class, () -> ExchangeTradeLinks.intent(target, "bnc://app.binance.com/trade/trade?at=spot&symbol=diausdt&action=BUY"));
    }
    @Test public void absentAppsNeverLaunchBrowserStoreChooserOrUnrestrictedIntent() {
        ExchangeTradeLinks.Target target = ExchangeTradeLinks.targets("GUN", "게이트아이오(USDT)").get(0);
        CapturingContext captured = new CapturingContext(context(), 10);
        assertFalse(ExchangeTradeLinks.launch(captured, target)); assertEquals(2, captured.attempts.size());
        for (Intent attempt : captured.attempts) assertEquals("com.gateio.gateio", attempt.getPackage());
        try { ExchangeTradeLinks.intent(target, "https://evil.test/trade/GUN_USDT"); fail("Reject arbitrary URLs"); }
        catch (IllegalArgumentException expected) { }
    }
    @Test public void exchangeNamesInEachListingAreClickableWithoutChangingNoticeOrSubscriptions() throws Exception {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.clear();
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            activity.onActivity(screen -> {
                CapturingContext captured = new CapturingContext(screen, 0); int[] closed = {0};
                String raw = "[테스트] 업비트 원화상장\nDIA/KRW | 바이낸스(USDT) · 코인베이스(USD) · 게이트아이오(USDT) | 시총 123억원\nGUN/KRW | 게이트아이오(USDT·이전 확인) | 시총 456억원";
                AlertStore.Row row = new AlertStore.Row("2e90620a-604a-41d4-8647-d41ab7741789", "listing", raw, System.currentTimeMillis());
                AlertDetailLayout detail = new AlertDetailLayout(captured, row, false, 0, 1, () -> closed[0]++, () -> {}, () -> {}, () -> {});
                screen.setContentView(detail);
                TextView dia = detail.findViewWithTag("listing-exchanges-DIA"), gun = detail.findViewWithTag("listing-exchanges-GUN");
                assertEquals("바이낸스(USDT) · 코인베이스(USD) · 게이트아이오(USDT)", dia.getText().toString());
                Spanned diaText = (Spanned) dia.getText(); ClickableSpan[] diaLinks = diaText.getSpans(0, diaText.length(), ClickableSpan.class);
                assertEquals(2, diaLinks.length); diaLinks[0].onClick(dia); diaLinks[1].onClick(dia);
                Spanned gunText = (Spanned) gun.getText(); ClickableSpan[] gunLinks = gunText.getSpans(0, gunText.length(), ClickableSpan.class);
                assertEquals(1, gunLinks.length); gunLinks[0].onClick(gun);
                assertEquals(3, closed[0]); assertEquals(3, captured.attempts.size());
                assertEquals("diausdt", captured.attempts.get(0).getData().getQueryParameter("symbol"));
                assertTrue(captured.attempts.get(2).getData().getPath().endsWith("GUN_USDT"));
                assertEquals(raw, ((TextView) detail.findViewWithTag("alert-full-text")).getText().toString());
                assertFalse(prefs.largePopupEnabled()); assertFalse(prefs.lockPopupEnabled());
                AlertDetailLayout chain = new AlertDetailLayout(captured, new AlertStore.Row(row.id, "chain", raw, row.at), true, 0, 1, () -> {}, () -> {}, () -> {}, () -> {});
                CharSequence chainText = ((TextView) chain.findViewWithTag("listing-exchanges-DIA")).getText();
                assertFalse(chainText instanceof Spanned && ((Spanned) chainText).getSpans(0, chainText.length(), ClickableSpan.class).length > 0);
            });
            java.util.concurrent.CountDownLatch frame = new java.util.concurrent.CountDownLatch(1);
            activity.onActivity(screen -> {
                android.view.View decor = screen.getWindow().getDecorView();
                decor.getViewTreeObserver().registerFrameCommitCallback(() -> decor.postOnAnimation(() -> decor.postOnAnimation(frame::countDown)));
                decor.postInvalidateOnAnimation();
            });
            assertTrue(frame.await(5, java.util.concurrent.TimeUnit.SECONDS));
            android.graphics.Bitmap bitmap = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
            assertNotNull(bitmap);
            android.content.ContentValues values = new android.content.ContentValues();
            values.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, "exchange-app-only-links.png");
            values.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png");
            values.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/BlockscopeTests");
            android.net.Uri uri = context().getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            assertNotNull(uri);
            try (java.io.OutputStream output = context().getContentResolver().openOutputStream(uri)) { assertNotNull(output); assertTrue(bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, output)); }
            finally { bitmap.recycle(); }
        }
    }
}
