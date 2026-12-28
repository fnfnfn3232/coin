package live.blockscope.alerts;

import org.junit.Test;
import java.util.List;
import static org.junit.Assert.*;

public class ExchangeTradeLinksTest {
    @Test public void onlyPreparedUsdtSpotLabelsBecomeAppLinks() {
        String exchanges = "바이낸스(USDT) · 코인베이스(USD) · 게이트아이오(USDT·이전 확인) · 일부 미확인";
        List<ExchangeTradeLinks.Target> links = ExchangeTradeLinks.targets("DIA", exchanges);
        assertEquals(2, links.size());
        assertEquals("com.binance.dev", links.get(0).packageName);
        assertEquals("com.gateio.gateio", links.get(1).packageName);
        for (ExchangeTradeLinks.Target target : links) {
            assertEquals("DIA/USDT", target.pair);
            assertTrue(exchanges.substring(target.start, target.end).startsWith(target.label + "(USDT"));
            if (target.packageName.equals("com.binance.dev")) {
                assertEquals(java.util.Collections.singletonList("bnc://app.binance.com/trade/trade?at=spot&symbol=diausdt"), target.routes);
            } else {
                assertEquals(java.util.Arrays.asList("https://gate.com/trade/DIA_USDT", "https://gate.io/trade/DIA_USDT"), target.routes);
            }
            for (String route : target.routes) {
                assertFalse(route.contains("futures"));
                assertFalse(route.contains("action=BUY"));
            }
        }
    }
    @Test public void invalidSymbolsAndOtherMarketsNeverProduceTradeRoutes() {
        for (String symbol : new String[]{null, "", "DIA/USDT", "../DIA", "DIA?buy=1", "dia", "DIA%2fBTC"})
            assertTrue(ExchangeTradeLinks.targets(symbol, "바이낸스(USDT)").isEmpty());
        assertTrue(ExchangeTradeLinks.targets("DIA", null).isEmpty());
        for (String label : new String[]{"해외 현물 미확인", "바이낸스(USD)", "바이낸스 선물(USDT)", "가짜바이낸스(USDT)", "게이트아이오(USDT·미확인)"})
            assertTrue(ExchangeTradeLinks.targets("DIA", label).isEmpty());
    }
    @Test public void simultaneousAssetsKeepTheirOwnPair() {
        AlertPresentation parsed = new AlertPresentation("DIA/KRW | 바이낸스(USDT) | 시총 123억원\nGUN/KRW | 게이트아이오(USDT) | 시총 456억원");
        assertEquals("DIA/USDT", ExchangeTradeLinks.targets(parsed.assets.get(0).symbol, parsed.assets.get(0).exchanges).get(0).pair);
        assertEquals("GUN/USDT", ExchangeTradeLinks.targets(parsed.assets.get(1).symbol, parsed.assets.get(1).exchanges).get(0).pair);
    }
}
