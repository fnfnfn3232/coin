package live.blockscope.alerts;
import org.junit.Test;
import static org.junit.Assert.assertEquals;
public class AlertRowTest {
    @Test public void diagnosticAndRealTitlesAreDistinct() {
        assertEquals("[테스트] 업비트 원화상장 공지", new AlertStore.Row("id", "listing", "[테스트] sample", 1).title());
        assertEquals("\u2726 업비트 원화상장 공지 \u2726", new AlertStore.Row("id", "listing", "GUN/KRW", 1).title());
        assertEquals("\u2726 체인 중단 감지 \u2726", new AlertStore.Row("id", "chain", "halt", 1).title());
        assertEquals("[테스트] 체인 중단 감지", new AlertStore.Row("id", "chain", "[테스트] halt", 1).title());
    }
}
