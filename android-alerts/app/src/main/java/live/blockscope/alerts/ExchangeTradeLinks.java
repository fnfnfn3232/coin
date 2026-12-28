package live.blockscope.alerts;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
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
            routes = binance ? Collections.singletonList("bnc://app.binance.com/trade/trade?at=spot&symbol=" + symbol.toLowerCase(Locale.ROOT) + "usdt")
                : Arrays.asList("https://gate.com/trade/" + symbol + "_USDT", "https://gate.io/trade/" + symbol + "_USDT");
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
    private static PackageInfo installed(Context context, Target target) {
        try { return context.getPackageManager().getPackageInfo(target.packageName, 0); }
        catch (PackageManager.NameNotFoundException ignored) { return null; }
    }
    static String status(Context context, Target target) {
        PackageInfo info = installed(context, target);
        if (info == null) return "설치된 앱을 찾지 못함";
        if (info.applicationInfo == null || !info.applicationInfo.enabled) return "앱 비활성화됨";
        boolean handles = false;
        for (String route : target.routes) if (context.getPackageManager().resolveActivity(intent(target, route), PackageManager.MATCH_DEFAULT_ONLY) != null) handles = true;
        return "버전 " + info.versionName + " · " + (handles ? "연결 요청 가능" : "거래쌍 연결 형식 미지원");
    }
    static String diagnostics(Context context) {
        StringBuilder report = new StringBuilder();
        for (Target target : targets("BTC", "바이낸스(USDT) · 게이트아이오(USDT)")) {
            if (report.length() > 0) report.append('\n');
            report.append(target.label).append(": ").append(status(context, target));
        }
        return report.toString();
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
        else Toast.makeText(context, target.label + " " + target.pair + " 연결 요청을 처리하지 못했습니다.\n" + status(context, target), Toast.LENGTH_LONG).show();
    }
}
