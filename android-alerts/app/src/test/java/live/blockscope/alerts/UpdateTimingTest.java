package live.blockscope.alerts;

import java.util.Set;
import org.junit.Test;
import static org.junit.Assert.*;

public class UpdateTimingTest {
    @Test public void backwardClockDoesNotDisableFutureChecks() {
        assertTrue(UpdateTiming.due(900, 1000, 3600000));
        assertTrue(UpdateTiming.due(5000, 0, 3600000));
        assertFalse(UpdateTiming.due(1001, 1000, 3600000));
        assertTrue(UpdateTiming.due(3601000, 1000, 3600000));
    }
    @Test public void orderedRequestsReplaceLegacyWallClockTags() {
        assertTrue(UpdateTiming.compare(Set.of("update-order-v2-1"), Set.of("update-request-9999999999999")) > 0);
        assertTrue(UpdateTiming.compare(Set.of("update-order-v2-2"), Set.of("update-order-v2-1")) > 0);
        assertEquals(0, UpdateTiming.compare(Set.of("update-request-invalid"), Set.of("unrelated")));
    }
}
