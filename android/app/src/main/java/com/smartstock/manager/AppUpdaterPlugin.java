package com.smartstock.manager;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String UPDATE_HOST = "smartstock-manager.pages.dev";
    private static final String UPDATE_PATH = "/downloads/smartstock.apk";
    private static final int MAX_APK_SIZE_BYTES = 250 * 1024 * 1024;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void getInstalledVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(
                getContext().getPackageName(), 0
            );
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            JSObject result = new JSObject();
            result.put("versionCode", versionCode);
            result.put("versionName", info.versionName);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not read the installed app version.", error);
        }
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        String apkUrl = call.getString("url");
        String expectedSha256 = call.getString("sha256");
        if (!isApprovedUrl(apkUrl) || expectedSha256 == null ||
            !expectedSha256.matches("(?i)[a-f0-9]{64}")) {
            call.reject("The Android update URL or checksum is invalid.");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent settingsIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
            );
            getActivity().startActivity(settingsIntent);
            JSObject result = new JSObject();
            result.put("status", "permission_required");
            call.resolve(result);
            return;
        }

        EXECUTOR.execute(() -> downloadAndOpenInstaller(call, apkUrl, expectedSha256));
    }

    private boolean isApprovedUrl(String value) {
        try {
            Uri uri = Uri.parse(value);
            return "https".equals(uri.getScheme()) &&
                UPDATE_HOST.equals(uri.getHost()) &&
                UPDATE_PATH.equals(uri.getPath()) &&
                (uri.getPort() == -1 || uri.getPort() == 443) &&
                uri.getUserInfo() == null &&
                uri.getQuery() == null &&
                uri.getFragment() == null;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void downloadAndOpenInstaller(PluginCall call, String apkUrl, String expectedSha256) {
        File updatesDirectory = new File(getContext().getCacheDir(), "updates");
        File apkFile = new File(updatesDirectory, "smartstock-update.apk");
        File partialFile = new File(updatesDirectory, "smartstock-update.apk.part");
        HttpURLConnection connection = null;
        try {
            if (!updatesDirectory.exists() && !updatesDirectory.mkdirs()) {
                throw new IllegalStateException("Could not create the update cache directory.");
            }

            URL url = new URL(apkUrl);
            connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(60000);
            connection.setInstanceFollowRedirects(false);
            connection.connect();
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) {
                throw new IllegalStateException("The update server did not return the APK.");
            }
            int contentLength = connection.getContentLength();
            if (contentLength > MAX_APK_SIZE_BYTES) {
                throw new IllegalStateException("The update APK exceeds the allowed size.");
            }

            try (InputStream input = connection.getInputStream();
                 FileOutputStream output = new FileOutputStream(partialFile)) {
                byte[] buffer = new byte[8192];
                int totalBytes = 0;
                int read;
                while ((read = input.read(buffer)) != -1) {
                    totalBytes += read;
                    if (totalBytes > MAX_APK_SIZE_BYTES) {
                        throw new IllegalStateException("The update APK exceeds the allowed size.");
                    }
                    output.write(buffer, 0, read);
                }
            }

            String actualSha256 = sha256(partialFile);
            if (!actualSha256.equals(expectedSha256.toLowerCase(Locale.ROOT))) {
                throw new IllegalStateException("The downloaded update failed its checksum check.");
            }
            if (apkFile.exists() && !apkFile.delete()) {
                throw new IllegalStateException("Could not replace the cached update.");
            }
            if (!partialFile.renameTo(apkFile)) {
                throw new IllegalStateException("Could not finalize the downloaded update.");
            }

            Uri apkUri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(installIntent);

            JSObject result = new JSObject();
            result.put("status", "installer_opened");
            call.resolve(result);
        } catch (Exception error) {
            partialFile.delete();
            call.reject("Could not download or open the Android update installer.", error);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) digest.update(buffer, 0, read);
        }

        StringBuilder output = new StringBuilder();
        for (byte value : digest.digest()) output.append(String.format("%02x", value));
        return output.toString();
    }
}
