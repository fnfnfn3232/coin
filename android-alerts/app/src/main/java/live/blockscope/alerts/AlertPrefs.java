package live.blockscope.alerts;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

final class AlertPrefs {
    private static final Object STATE_LOCK = new Object();
    private final SharedPreferences prefs;
    AlertPrefs(Context context) { prefs = context.getSharedPreferences("native-alerts", Context.MODE_PRIVATE); }
    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore"); store.load(null);
        if (store.containsAlias("blockscope-device-v1")) return (SecretKey) store.getKey("blockscope-device-v1", null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder("blockscope-device-v1", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    void pair(JSONObject result) throws Exception { synchronized (STATE_LOCK) {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(BuildConfig.APPLICATION_ID.getBytes(StandardCharsets.UTF_8));
        JSONObject encrypted = new JSONObject().put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
            .put("value", Base64.encodeToString(cipher.doFinal(result.getString("token").getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP));
        prefs.edit().putString("secret", encrypted.toString()).putString("firebase", result.getJSONObject("firebase").toString()).remove("registrationAck").remove("recoveryCompleted").commit();
    } }
    String token() { synchronized (STATE_LOCK) {
        try {
            JSONObject encrypted = new JSONObject(prefs.getString("secret", ""));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(encrypted.getString("iv"), Base64.NO_WRAP)));
            cipher.updateAAD(BuildConfig.APPLICATION_ID.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(Base64.decode(encrypted.getString("value"), Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception ignored) { return ""; }
    } }
    JSONObject firebase() { try { return new JSONObject(prefs.getString("firebase", "")); } catch (Exception ignored) { return null; } }
    boolean hasPairing() { return !prefs.getString("secret", "").isEmpty(); }
    boolean enabled(String kind) { return prefs.getBoolean(kind, true); }
    boolean largePopupEnabled() { return prefs.getBoolean("largePopup", false); }
    void largePopupEnabled(boolean value) { prefs.edit().putBoolean("largePopup", value).apply(); }
    boolean lockPopupEnabled() { return prefs.getBoolean("lockPopup", false); }
    void lockPopupEnabled(boolean value) { prefs.edit().putBoolean("lockPopup", value).apply(); }
    int popupMode() { int value = prefs.getInt("popupMode", 0); return value >= 0 && value <= 2 ? value : 0; }
    boolean popupAutoClose() { return prefs.getBoolean("popupAutoClose", true); }
    void popupPolicy(int mode, boolean autoClose) { prefs.edit().putInt("popupMode", mode >= 0 && mode <= 2 ? mode : 0).putBoolean("popupAutoClose", autoClose).apply(); }
    String popupId() { return prefs.getString("popupId", ""); }
    long popupUntil() { return prefs.getLong("popupUntil", 0); }
    void rememberPopup(String id, long until) { prefs.edit().putString("popupId", id).putLong("popupUntil", until).apply(); }
    void forgetPopup(String id) { if (id.equals(popupId())) prefs.edit().remove("popupId").remove("popupUntil").apply(); }
    void enabled(String kind, boolean value) { prefs.edit().putBoolean(kind, value).apply(); }
    void displayHealthChecked(String code) {
        SharedPreferences.Editor change = prefs.edit().putString("displayHealthCode", code).putLong("displayHealthCheckedAt", System.currentTimeMillis());
        if (code.isEmpty()) change.remove("displayWarningKey").remove("displayWarningAt").remove("displayPromptKey").remove("displayPromptAt");
        change.apply();
    }
    long displayHealthCheckedAt() { return prefs.getLong("displayHealthCheckedAt", 0); }
    String displayHealthCode() { return prefs.getString("displayHealthCode", ""); }
    boolean displayWarningDue(String key, long now, long interval) { return reminderDue(key, now, interval, "displayWarningKey", "displayWarningAt"); }
    long displayWarningAt() { return prefs.getLong("displayWarningAt", 0); }
    String displayWarningResult() { return prefs.getString("displayWarningResult", ""); }
    void displayWarningResult(String result) { prefs.edit().putString("displayWarningResult", result).apply(); }
    void displayWarningPosted(String key, long now) { prefs.edit().putString("displayWarningKey", key).putLong("displayWarningAt", now).apply(); }
    boolean displayPromptDue(String key, long now) { return reminderDue(key, now, java.util.concurrent.TimeUnit.HOURS.toMillis(12), "displayPromptKey", "displayPromptAt"); }
    void displayPromptShown(String key, long now) { prefs.edit().putString("displayPromptKey", key).putLong("displayPromptAt", now).apply(); }
    private boolean reminderDue(String key, long now, long interval, String keyName, String timeName) {
        long previous = prefs.getLong(timeName, 0);
        return !key.equals(prefs.getString(keyName, "")) || now < previous || now - previous >= interval;
    }
    long requestRegistration() { synchronized (STATE_LOCK) { long next = prefs.getLong("registrationRequested", 0) + 1; prefs.edit().putLong("registrationRequested", next).apply(); return next; } }
    long registrationRequested() { return prefs.getLong("registrationRequested", 0); }
    long registrationAck() { return prefs.getLong("registrationAck", -1); }
    void registrationAck(long revision) { prefs.edit().putLong("registrationAck", revision).apply(); }
    boolean acknowledgeRegistration(long revision, String device) { synchronized (STATE_LOCK) {
        if (device.isEmpty() || !device.equals(token())) return false;
        prefs.edit().putLong("registrationAck", revision).apply(); return true;
    } }
    long lastSync() { return prefs.getLong("lastSync", 0); }
    void synced() { prefs.edit().putLong("lastSync", System.currentTimeMillis()).apply(); }
    long lastPushAt() { return prefs.getLong("lastPushAt", 0); }
    void pushReceived() { prefs.edit().putLong("lastPushAt", System.currentTimeMillis()).apply(); }
    long recoveryCheckedAt() { return prefs.getLong("recoveryCheckedAt", 0); }
    String recoveryError() { return prefs.getString("recoveryError", ""); }
    void recoveryChecked(String error) { prefs.edit().putLong("recoveryCheckedAt", System.currentTimeMillis()).putString("recoveryError", error).apply(); }
    long requestRecovery() { synchronized (STATE_LOCK) { long next = recoveryRequested() + 1; prefs.edit().putLong("recoveryRequested", next).apply(); return next; } }
    long recoveryRequested() { return prefs.getLong("recoveryRequested", 0); }
    long recoveryCompleted() { return prefs.getLong("recoveryCompleted", -1); }
    boolean acknowledgeRecovery(long revision, String device) { synchronized (STATE_LOCK) {
        if (device.isEmpty() || !device.equals(token())) return false;
        prefs.edit().putLong("recoveryCompleted", revision).apply(); return true;
    } }
    long lastNotificationAt() { return prefs.getLong("lastNotificationAt", 0); }
    String notificationOutcome() { return prefs.getString("notificationOutcome", ""); }
    void notificationAttempt(String result) {
        SharedPreferences.Editor change = prefs.edit().putString("notificationOutcome", result);
        if ("posted".equals(result)) change.putLong("lastNotificationAt", System.currentTimeMillis()); change.apply();
    }
    void fullScreenAttempt(String result) { prefs.edit().putLong("fullScreenAttemptAt", System.currentTimeMillis()).putString("fullScreenResult", result).apply(); }
    long fullScreenAttemptAt() { return prefs.getLong("fullScreenAttemptAt", 0); }
    String fullScreenResult() { return prefs.getString("fullScreenResult", "아직 요청 기록 없음"); }
    void lockWindowActivated() { prefs.edit().putLong("lockWindowActivatedAt", System.currentTimeMillis()).apply(); }
    long lockWindowActivatedAt() { return prefs.getLong("lockWindowActivatedAt", 0); }
    long updateCheckedAt() { return prefs.getLong("updateCheckedAt", 0); }
    String updateError() { return prefs.getString("updateError", ""); }
    String updateResult() { return prefs.getString("updateResult", ""); }
    String updateVersion() { return prefs.getString("updateVersion", ""); }
    int updateCheckedBuild() { return prefs.getInt("updateCheckedBuild", 0); }
    long updateCompletion() { return prefs.getLong("updateCompletion", 0); }
    JSONObject readyUpdate() { try { return new JSONObject(prefs.getString("readyUpdate", "")); } catch (Exception ignored) { return null; } }
    void updateChecked(String result, String error, String version) { synchronized (STATE_LOCK) {
        prefs.edit().putLong("updateCheckedAt", System.currentTimeMillis()).putString("updateResult", result)
            .putString("updateError", error).putString("updateVersion", version).putInt("updateCheckedBuild", BuildConfig.VERSION_CODE)
            .putLong("updateCompletion", updateCompletion() + 1).apply();
    } }
    void readyUpdate(JSONObject release) { synchronized (STATE_LOCK) { prefs.edit().putString("readyUpdate", release == null ? "" : release.toString()).apply(); } }
    boolean clearReadyUpdate(String digest) { synchronized (STATE_LOCK) {
        JSONObject current = readyUpdate();
        if (current == null || !digest.equals(current.optString("sha256"))) return false;
        prefs.edit().remove("readyUpdate").apply(); return true;
    } }
    void clear() { synchronized (STATE_LOCK) { prefs.edit().clear().commit(); } }
}
