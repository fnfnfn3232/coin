package live.blockscope.alerts;

import org.junit.Test;
import static org.junit.Assert.*;

public class AlertPresentationTest {
    @Test public void preparedListingFieldsAndOriginalTextArePreserved() {
        String raw = "[거래소 알림] 업비트 원화 신규 상장 공지\nDIA/KRW | 바이낸스(USDT) · 코인베이스(USD) | 시총 약 368억원 (이전 자료)\n디아(DIA) 신규 거래지원 안내 (KRW, BTC 마켓)\nhttps://www.upbit.com/service_center/notice?id=1";
        AlertPresentation parsed = new AlertPresentation(raw);
        assertEquals(raw, parsed.raw); assertEquals(1, parsed.assets.size());
        AlertPresentation.Asset asset = parsed.assets.get(0);
        assertEquals("디아", asset.name); assertEquals("DIA/KRW", asset.pair);
        assertEquals("시총 약 368억원 (이전 자료)", asset.cap); assertEquals("바이낸스(USDT) · 코인베이스(USD)", asset.exchanges);
        assertEquals(asset.pair, raw.substring(asset.pairStart, asset.pairEnd));
        assertEquals("\u2726 업비트 원화상장 공지 · 디아 · DIA/KRW", parsed.primaryTitle());
    }
    @Test public void simultaneousListingsRemainSeparateAndUnknownInformationIsNeverInvented() {
        AlertPresentation parsed = new AlertPresentation("[테스트] 가상 예시\nAAA/KRW | 해외 현물 미확인 | 시총 미확인\nBBB/KRW | 게이트아이오(USDT) | 시총 약 123억원\n알파(AAA), 베타(BBB) 원화 상장\n전체 원문 마지막 줄");
        assertEquals(2, parsed.assets.size()); assertEquals("알파", parsed.assets.get(0).name); assertEquals("베타", parsed.assets.get(1).name);
        assertEquals("시총 미확인", parsed.assets.get(0).cap); assertTrue(parsed.primaryTitle().startsWith("[테스트] 업비트 원화상장 공지 · "));
        assertTrue(parsed.raw.endsWith("전체 원문 마지막 줄"));
        AlertPresentation noName = new AlertPresentation("DIA/KRW | 바이낸스(USDT) | 시총 미확인"); assertEquals("DIA", noName.assets.get(0).name);
        AlertPresentation malformed = new AlertPresentation("DIA/KRW | 시총 123억원\n트랜잭션 지연 원문"); assertEquals(0, malformed.assets.size()); assertTrue(malformed.raw.contains("트랜잭션"));
    }
}
