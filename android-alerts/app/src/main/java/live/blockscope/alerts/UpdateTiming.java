package live.blockscope.alerts;

import java.util.Set;

final class UpdateTiming {
    static final String ORDER = "update-order-v2-", LEGACY = "update-request-";
    static boolean due(long now, long previous, long interval) { return previous <= 0 || now < previous || now - previous >= interval; }
    private static long value(Set<String> tags, String prefix) {
        long result = -1;
        for (String tag : tags) if (tag.startsWith(prefix)) try { result = Math.max(result, Long.parseLong(tag.substring(prefix.length()))); } catch (NumberFormatException ignored) { }
        return result;
    }
    static int compare(Set<String> left, Set<String> right) {
        long a = value(left, ORDER), b = value(right, ORDER);
        if ((a >= 0) != (b >= 0)) return a >= 0 ? 1 : -1;
        return Long.compare(a >= 0 ? a : value(left, LEGACY), b >= 0 ? b : value(right, LEGACY));
    }
}
