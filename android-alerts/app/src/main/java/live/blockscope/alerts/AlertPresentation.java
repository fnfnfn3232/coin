package live.blockscope.alerts;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class AlertPresentation {
    private static final Pattern LISTING = Pattern.compile("(?m)^\\s*([A-Z0-9]{1,30})/KRW\\s*\\|\\s*([^\\r\\n|]+)\\|\\s*(시총[^\\r\\n]*)$");
    static final class Asset {
        final String symbol, pair, name, exchanges, cap;
        final int pairStart, pairEnd, exchangesStart, exchangesEnd, capStart, capEnd;
        Asset(String raw, Matcher match) {
            symbol = match.group(1); pair = symbol + "/KRW";
            exchanges = match.group(2).trim(); cap = match.group(3).trim();
            pairStart = match.start(1); pairEnd = match.end(1) + 4;
            exchangesStart = match.start(2); exchangesEnd = match.end(2); capStart = match.start(3); capEnd = match.end(3);
            Matcher title = Pattern.compile("([\\p{L}\\p{N}][\\p{L}\\p{N} .·'_’-]{0,60})\\(\\s*" + Pattern.quote(symbol) + "\\s*\\)").matcher(raw);
            name = title.find() ? title.group(1).trim() : symbol;
        }
    }
    final String raw; final List<Asset> assets;
    AlertPresentation(String text) {
        raw = text == null ? "" : text;
        List<Asset> result = new ArrayList<>(); Matcher match = LISTING.matcher(raw);
        while (match.find()) result.add(new Asset(raw, match));
        assets = Collections.unmodifiableList(result);
    }
    String primaryTitle() {
        if (assets.isEmpty()) return "";
        Asset first = assets.get(0);
        return (raw.startsWith("[테스트") ? "[테스트] " : "\u2726 ") + "업비트 원화상장 공지 · " + (first.name.equals(first.symbol) ? first.pair : first.name + " · " + first.pair)
            + (assets.size() > 1 ? " 외 " + (assets.size() - 1) + "개" : "");
    }
    String primarySummary() { return assets.isEmpty() ? raw : assets.get(0).cap + " · " + assets.get(0).exchanges; }
}
