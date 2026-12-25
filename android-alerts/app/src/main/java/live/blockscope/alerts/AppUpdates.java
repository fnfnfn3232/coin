package live.blockscope.alerts;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import java.io.File;
import java.io.FileInputStream;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

final class AppUpdates {
    static final long MAX_BYTES = 20L * 1024 * 1024;
    static final class Release {
        final int versionCode; final long size; final String versionName, sha256, certificateSha256; final JSONObject json;
        Release(JSONObject value) throws Exception {
            if (value == null || !value.getString("packageName").equals(BuildConfig.APPLICATION_ID)) throw new Exception("native_update_verification_failed");
            long code = value.getLong("versionCode"); size = value.getLong("size"); versionName = value.getString("versionName");
            sha256 = value.getString("sha256"); certificateSha256 = value.getString("certificateSha256");
            if (code <= 0 || code > 2100000000 || size < 1024 || size > MAX_BYTES || !versionName.matches("[0-9]+\\.[0-9]+\\.[0-9]+(?:[-.][A-Za-z0-9]+)*") || versionName.length() > 60
                || !sha256.matches("[a-f0-9]{64}") || !certificateSha256.matches("[a-f0-9]{64}")) throw new Exception("native_update_verification_failed");
            versionCode = (int) code; json = new JSONObject(value.toString());
        }
    }
    static File directory(Context context) throws Exception {
        File directory = new File(context.getCacheDir(), "updates");
        if (!directory.isDirectory() && !directory.mkdirs()) throw new Exception("native_update_download_failed");
        return directory;
    }
    static File file(Context context, Release release) throws Exception { return new File(directory(context), release.versionCode + "-" + release.sha256 + ".apk"); }
    static Release ready(Context context) {
        try {
            AlertPrefs prefs = new AlertPrefs(context);
            if (prefs.token().isEmpty()) return null;
            Release release = new Release(prefs.readyUpdate());
            return release.versionCode > BuildConfig.VERSION_CODE && file(context, release).length() == release.size ? release : null;
        } catch (Exception ignored) { return null; }
    }
    static String digest(File file) throws Exception {
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(file)) { byte[] buffer = new byte[32768]; int count; while ((count = input.read(buffer)) != -1) hash.update(buffer, 0, count); }
        return hex(hash.digest());
    }
    private static String hex(byte[] bytes) { StringBuilder out = new StringBuilder(); for (byte value : bytes) out.append(String.format(java.util.Locale.ROOT, "%02x", value & 255)); return out.toString(); }
    @SuppressWarnings("deprecation") private static Signature[] signers(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners() : info.signatures;
    }
    private static Set<String> signerDigests(PackageInfo info) throws Exception {
        Set<String> out = new HashSet<>(); Signature[] signatures = signers(info);
        if (signatures != null) for (Signature signature : signatures) out.add(hex(MessageDigest.getInstance("SHA-256").digest(signature.toByteArray())));
        return out;
    }
    @SuppressWarnings("deprecation") static void verify(Context context, File file, Release release, long installedVersion) throws Exception {
        if (file.length() != release.size || !digest(file).equals(release.sha256) || release.versionCode <= installedVersion) throw new Exception("native_update_verification_failed");
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageManager manager = context.getPackageManager();
        PackageInfo archive = manager.getPackageArchiveInfo(file.getAbsolutePath(), flags), installed = manager.getPackageInfo(context.getPackageName(), flags);
        if (archive == null || !BuildConfig.APPLICATION_ID.equals(archive.packageName) || !release.versionName.equals(archive.versionName)
            || (Build.VERSION.SDK_INT >= 28 ? archive.getLongVersionCode() : archive.versionCode) != release.versionCode) throw new Exception("native_update_verification_failed");
        Set<String> expected = signerDigests(installed), actual = signerDigests(archive);
        if (expected.isEmpty() || !expected.equals(actual) || actual.size() != 1 || !actual.contains(release.certificateSha256)) throw new Exception("native_update_verification_failed");
    }
    static void clean(Context context, File keep) throws Exception {
        File[] files = directory(context).listFiles();
        if (files != null) for (File file : files) if (file.isFile() && !file.equals(keep)) file.delete();
    }
}
