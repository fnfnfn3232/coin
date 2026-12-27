package live.blockscope.alerts;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ExchangeTradeLinks {
    private static final Pattern LABEL = Pattern.compile("(?<![\\p{L}\\p{N}])(바이낸스|게이트아이오)\\(USDT(?:·이전 확인)?\\)");
    static final class Target {
        final String label, pair, packageName;
        final int start, end;
        final List<String> routes;
        private Target(String symbol, Matcher match) {
            label = match.group(1); pair = symbol + "/USDT"; start = match.start(); end = match.end();
            boolean binance = label.equals("바이낸스");
            packageName = binance ? "com.binance.dev" : "com.gateio.gateio";
            routes = binance ? Arrays.asList("https://www.binance.com/en/trade/" + symbol + "_USDT?type=spot",
                "https://app.binance.com/en/trade/" + symbol + "_USDT?type=spot")
                : Arrays.asList("https://www.gate.com/trade/" + symbol + "_USDT", "https://www.gate.io/trade/" + symbol + "_USDT");
        }
    }
    static List<Target> targets(String symbol, String exchanges) {
        List<Target> result = new ArrayList<>();
        if (symbol == null || !symbol.matches("[A-Z0-9]{1,30}") || exchanges == null) return result;
        Matcher match = LABEL.matcher(exchanges);
        while (match.find()) result.add(new Target(symbol, match));
        return result;
    }
    static Intent intent(Target target, String route) {
        if (!target.routes.contains(route)) throw new IllegalArgumentException("unsupported_trade_route");
        // An explicit package prevents Android from falling back to a browser or another app.
        return new Intent(Intent.ACTION_VIEW, Uri.parse(route)).setPackage(target.packageName)
            .addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }
    static boolean launch(Context context, Target target) {
        for (String route : target.routes) {
            try { context.startActivity(intent(target, route)); return true; }
            catch (ActivityNotFoundException | SecurityException ignored) { }
        }
        return false;
    }
    static void open(Context context, Target target, Runnable opened) {
        KeyguardManager keyguard = context.getSystemService(KeyguardManager.class);
        if (keyguard != null && keyguard.isKeyguardLocked()) {
            if (context instanceof Activity) keyguard.requestDismissKeyguard((Activity) context, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() {
                    Activity activity = (Activity) context;
                    if (!activity.isFinishing() && !activity.isDestroyed()) openUnlocked(context, target, opened);
                }
            });
            else Toast.makeText(context, "잠금을 해제한 뒤 거래소를 눌러 주세요.", Toast.LENGTH_LONG).show();
            return;
        }
        openUnlocked(context, target, opened);
    }
    private static void openUnlocked(Context context, Target target, Runnable opened) {
        if (launch(context, target)) opened.run();
        else Toast.makeText(context, target.label + " 앱에서 " + target.pair + "를 열 수 없습니다. 앱 설치·업데이트 상태를 확인해 주세요.", Toast.LENGTH_LONG).show();
    }
}
