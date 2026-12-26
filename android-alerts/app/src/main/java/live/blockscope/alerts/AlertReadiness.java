package live.blockscope.alerts;

import android.app.ActivityManager;
import android.app.NotificationManager;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.PowerManager;
import com.google.android.gms.common.GoogleApiAvailabilityLight;
import com.google.android.gms.common.ConnectionResult;

final class AlertReadiness {
    static String network(Context context) {
        ConnectivityManager manager = context.getSystemService(ConnectivityManager.class);
        NetworkCapabilities caps = manager.getNetworkCapabilities(manager.getActiveNetwork());
        return networkState(caps != null, caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET),
            caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED));
    }
    static String networkState(boolean connected, boolean internet, boolean validated) {
        if (!connected) return "활성 네트워크 없음 · 실시간 수신 불가";
        if (!internet) return "인터넷용 네트워크 연결 확인 필요";
        return validated ? "인터넷 연결 검증됨 · 푸시 연결 확인과는 다릅니다." : "인터넷 연결 검증 대기 · VPN·포털·일시적 지연 확인";
    }
    static String background(Context context) {
        if (Build.VERSION.SDK_INT >= 28 && context.getSystemService(ActivityManager.class).isBackgroundRestricted()) return "백그라운드 제한됨 · 지연 가능";
        return "Android 백그라운드 제한 없음 · 삼성 절전 앱 목록은 별도 확인";
    }
    static String battery(Context context) {
        PowerManager manager = context.getSystemService(PowerManager.class);
        if (manager.isPowerSaveMode()) return "절전 모드 켜짐 · 제조사 설정에 따라 지연 가능";
        return manager.isIgnoringBatteryOptimizations(context.getPackageName()) ? "배터리 최적화 예외" : "시스템 배터리 관리 · 고우선순위 FCM 사용";
    }
    static String dataSaver(Context context) {
        int status = context.getSystemService(ConnectivityManager.class).getRestrictBackgroundStatus();
        return status == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED ? "데이터 절약 제한됨 · 모바일 데이터 지연 가능"
            : status == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_WHITELISTED ? "데이터 절약 예외" : "데이터 절약 제한 없음";
    }
    static String interruptions(Context context) {
        int filter = context.getSystemService(NotificationManager.class).getCurrentInterruptionFilter();
        return filter == NotificationManager.INTERRUPTION_FILTER_ALL ? "방해 금지 꺼짐" : "방해 금지 또는 시스템 알림 필터 확인 필요";
    }
    static String google(Context context) {
        return GoogleApiAvailabilityLight.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS ? "Google Play 서비스 사용 가능" : "Google Play 서비스 업데이트·사용 설정 확인 필요";
    }
    private AlertReadiness() { }
}
