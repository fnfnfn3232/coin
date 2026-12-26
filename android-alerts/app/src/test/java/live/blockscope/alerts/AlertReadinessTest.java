package live.blockscope.alerts;

import org.junit.Test;
import static org.junit.Assert.*;

public class AlertReadinessTest {
    @Test public void missingValidationDoesNotClaimThatAVpnNetworkIsOffline() {
        assertTrue(AlertReadiness.networkState(true, true, false).contains("검증 대기"));
        assertFalse(AlertReadiness.networkState(true, true, false).contains("수신 불가"));
        assertTrue(AlertReadiness.networkState(false, false, false).contains("활성 네트워크 없음"));
        assertTrue(AlertReadiness.networkState(true, true, true).contains("푸시 연결 확인과는 다릅니다"));
    }
}
