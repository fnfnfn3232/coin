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
        return request(action, body, authenticated, 0, "", false);
    }
    JSONObject freshHistory(long before, String beforeId) throws Exception { return request("history", null, true, before, beforeId, true); }
    private JSONObject request(String action, JSONObject body, boolean authenticated, long before, String beforeId, boolean fresh) throws Exception {
        if (!action.matches("pair|device|status|history|receipt|update|unlink")) throw new IllegalArgumentException("route");
        android.net.Uri.Builder uri = android.net.Uri.parse(BuildConfig.SERVER_URL + "/api/native-alerts/" + action).buildUpon();
        if (fresh) uri.appendQueryParameter("fresh", "1");
        if (before > 0) uri.appendQueryParameter("before", String.valueOf(before));
        if (!beforeId.isEmpty()) uri.appendQueryParameter("beforeId", beforeId);
        HttpURLConnection connection = (HttpURLConnection) new URL(uri.build().toString()).openConnection();
        try {
            connection.setConnectTimeout(10000); connection.setReadTimeout(12000); connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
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
            long deadline = android.os.SystemClock.elapsedRealtime() + 30000;
            try (InputStream input = stream) {
                byte[] buffer = new byte[8192]; int count;
                while ((count = input.read(buffer)) != -1) {
                    if (Thread.currentThread().isInterrupted() || android.os.SystemClock.elapsedRealtime() > deadline) throw new ApiException("native_network_error");
                    if (bytes.size() + count > 1024 * 1024) throw new ApiException("native_response_limit"); bytes.write(buffer, 0, count);
                }
            }
            JSONObject result;
            try { result = new JSONObject(bytes.toString(StandardCharsets.UTF_8.name())); }
            catch (org.json.JSONException error) { if (status < 200 || status >= 300) throw new ApiException("native_network_error"); throw error; }
            if (status < 200 || status >= 300) throw new ApiException(result.optString("error", "native_network_error"));
            return result;
        } finally { connection.disconnect(); }
    }
    void downloadUpdate(AppUpdates.Release release, java.io.File destination) throws Exception {
        String token = new AlertPrefs(context).token();
        if (token.isEmpty()) throw new ApiException("native_unauthorized");
        HttpURLConnection connection = (HttpURLConnection) new URL(BuildConfig.SERVER_URL + "/api/native-alerts/apk?version=" + release.versionCode + "&sha256=" + release.sha256).openConnection();
        boolean complete = false;
        try {
            connection.setConnectTimeout(10000); connection.setReadTimeout(20000); connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            int status = connection.getResponseCode();
            if (status == 401) throw new ApiException("native_unauthorized");
            if (status != 200) throw new ApiException("native_update_download_failed");
            long announcedSize = connection.getContentLengthLong();
            if (announcedSize >= 0 && announcedSize != release.size) throw new ApiException("native_update_download_failed");
            long bytes = 0, deadline = android.os.SystemClock.elapsedRealtime() + 60000;
            try (InputStream input = connection.getInputStream(); java.io.FileOutputStream output = new java.io.FileOutputStream(destination)) {
                byte[] buffer = new byte[32768]; int count;
                while ((count = input.read(buffer)) != -1) {
                    bytes += count;
                    if (Thread.currentThread().isInterrupted() || bytes > release.size || android.os.SystemClock.elapsedRealtime() > deadline) throw new ApiException("native_update_download_failed");
                    output.write(buffer, 0, count);
                }
            }
            if (bytes != release.size) throw new ApiException("native_update_download_failed");
            complete = true;
        } finally { connection.disconnect(); if (!complete) destination.delete(); }
    }
    static final class ApiException extends Exception { ApiException(String code) { super(code); } }
}
