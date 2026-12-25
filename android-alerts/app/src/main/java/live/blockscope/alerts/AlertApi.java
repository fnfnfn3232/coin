package live.blockscope.alerts;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

final class AlertApi {
    private final Context context;
    AlertApi(Context context) { this.context = context.getApplicationContext(); }
    JSONObject request(String action, JSONObject body, boolean authenticated) throws Exception {
        if (!action.matches("pair|device|status|history|receipt|unlink")) throw new IllegalArgumentException("route");
        HttpURLConnection connection = (HttpURLConnection) new URL(BuildConfig.SERVER_URL + "/api/native-alerts/" + action).openConnection();
        try {
            connection.setConnectTimeout(10000); connection.setReadTimeout(12000); connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod(body == null ? "GET" : "POST");
            connection.setRequestProperty("Accept", "application/json");
            if (authenticated) {
                String token = new AlertPrefs(context).token();
                if (token.isEmpty()) throw new ApiException("native_unauthorized");
                connection.setRequestProperty("Authorization", "Bearer " + token);
            }
            if (body != null) {
                connection.setDoOutput(true); connection.setRequestProperty("Content-Type", "application/json");
                try (java.io.OutputStream out = connection.getOutputStream()) { out.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            }
            int status = connection.getResponseCode();
            InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
            if (stream == null) throw new ApiException("native_network_error");
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream input = stream) {
                byte[] buffer = new byte[8192]; int count;
                while ((count = input.read(buffer)) != -1) { if (bytes.size() + count > 1024 * 1024) throw new ApiException("native_response_limit"); bytes.write(buffer, 0, count); }
            }
            JSONObject result = new JSONObject(bytes.toString(StandardCharsets.UTF_8.name()));
            if (status < 200 || status >= 300) throw new ApiException(result.optString("error", "native_network_error"));
            return result;
        } finally { connection.disconnect(); }
    }
    static final class ApiException extends Exception { ApiException(String code) { super(code); } }
}
