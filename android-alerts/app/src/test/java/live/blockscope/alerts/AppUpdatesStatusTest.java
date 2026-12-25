package live.blockscope.alerts;

import org.junit.Test;
import static org.junit.Assert.*;

public class AppUpdatesStatusTest {
    @Test public void runningPhasesDescribeActualWorkInsteadOfInstallation() {
        assertTrue(AppUpdates.activeStatus(null, "").contains("서버에서"));
        assertTrue(AppUpdates.activeStatus("downloading", "1.0.7").contains("1.0.7 설치 파일 다운로드 중"));
        assertTrue(AppUpdates.activeStatus("verifying", "1.0.7").contains("검증"));
    }
    @Test public void resultsSeparateLatestReadyUnavailableAndFailure() {
        assertEquals("최신 버전입니다. (현재 " + BuildConfig.VERSION_NAME + ")", AppUpdates.completedStatus("latest", BuildConfig.VERSION_NAME, ""));
        assertEquals("1.0.7 다운로드 완료 · 아직 설치되지 않았습니다.", AppUpdates.completedStatus("ready", "1.0.7", ""));
        assertTrue(AppUpdates.completedStatus("unavailable", "", "").contains("정보가 없습니다"));
        assertFalse(AppUpdates.completedStatus("unavailable", "", "").contains("최신"));
        assertTrue(AppUpdates.completedStatus("error", "", "native_update_verification_failed").contains("검증에 실패"));
        assertTrue(AppUpdates.completedStatus("error", "", "native_unauthorized").contains("다시 연결"));
        assertTrue(AppUpdates.completedStatus("error", "", "native_update_download_failed").contains("실패"));
        assertTrue(AppUpdates.completedStatus("", "", "").contains("아직"));
    }
}
