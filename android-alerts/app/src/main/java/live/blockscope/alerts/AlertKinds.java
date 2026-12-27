package live.blockscope.alerts;

final class AlertKinds {
    static boolean supported(String kind) { return "listing".equals(kind) || "chain".equals(kind) || "wallet".equals(kind); }
    static String subscription(String kind) { return "listing".equals(kind) ? "listings" : "wallet".equals(kind) ? "wallets" : "chains"; }
    static String channel(String kind) { return "listing".equals(kind) ? AlertNotifications.LISTINGS : "wallet".equals(kind) ? AlertNotifications.WALLETS : AlertNotifications.CHAINS; }
    static String label(String kind) { return "listing".equals(kind) ? "원화상장" : "wallet".equals(kind) ? "입출금 중단" : "체인"; }
    private AlertKinds() { }
}
