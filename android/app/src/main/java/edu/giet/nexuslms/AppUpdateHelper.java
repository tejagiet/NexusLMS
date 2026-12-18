package edu.giet.nexuslms;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.Bridge;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

final class AppUpdateHelper {

    private static final String TAG = "NexusAutoUpdate";
    private static final String PREFS = "nexus_app_update_prefs";
    private static final String KEY_LAST_CHECK_MS = "lastCheckMs";
    private static final String KEY_REMOTE_CODE = "remoteCode";
    private static final String KEY_REMOTE_NAME = "remoteName";
    private static final String KEY_RELEASE_NOTES = "releaseNotes";
    private static final String KEY_APK_URL = "apkUrl";
    private static final String KEY_PROMPTED_CODE = "promptedCode";
    private static final String KEY_NOTIFIED_CODE = "notifiedCode";
    private static final String KEY_PENDING_INSTALL_ON_RESUME = "pendingInstallOnResume";
    private static final String KEY_LAST_ERROR = "lastError";
    private static final String KEY_AUTO_UPDATE = "autoUpdateEnabled";

    private static final long FOREGROUND_THROTTLE_MS = 15 * 60_000L;
    private static final long BACKGROUND_THROTTLE_MS = 6 * 60 * 60_000L;
    private static final int UPDATE_NOTIF_ID = 44099;

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean BUSY = new AtomicBoolean(false);
    private static volatile WeakReference<MainActivity> activeActivity = new WeakReference<>(null);

    private AppUpdateHelper() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void attachActivity(MainActivity activity) {
        activeActivity = new WeakReference<>(activity);
    }

    static void detachActivity(MainActivity activity) {
        if (activeActivity.get() == activity) {
            activeActivity = new WeakReference<>(null);
        }
    }

    static long getInstalledVersionCode(Context ctx) {
        try {
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return info.getLongVersionCode();
            }
            @SuppressWarnings("deprecation")
            int legacy = info.versionCode;
            return legacy;
        } catch (Exception e) {
            return 1L;
        }
    }

    static String getInstalledVersionName(Context ctx) {
        try {
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return info.versionName != null ? info.versionName : "1.0.0";
        } catch (Exception e) {
            return "1.0.0";
        }
    }

    static boolean canInstallPackages(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        try {
            return ctx.getPackageManager().canRequestPackageInstalls();
        } catch (Exception e) {
            return false;
        }
    }

    private static File updatesDir(Context ctx) {
        File dir = new File(ctx.getApplicationContext().getFilesDir(), "updates");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private static File downloadedApkFile(Context ctx, long versionCode) {
        if (versionCode <= getInstalledVersionCode(ctx)) return null;
        File f = new File(updatesDir(ctx), "NEXUS-LMS-" + versionCode + ".apk");
        return (f.exists() && f.isFile() && f.length() > 100_000L) ? f : null;
    }

    private static void cleanupOldApks(Context ctx, long keepVersionCode) {
        File[] files = updatesDir(ctx).listFiles();
        if (files == null) return;
        String keepName = "NEXUS-LMS-" + keepVersionCode + ".apk";
        for (File file : files) {
            if (!file.getName().equals(keepName)) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        }
    }

    static JSONObject buildStateJson(Context ctx) {
        JSONObject json = new JSONObject();
        SharedPreferences p = prefs(ctx);
        long installedCode = getInstalledVersionCode(ctx);
        long remoteCode = p.getLong(KEY_REMOTE_CODE, installedCode);
        File readyApk = downloadedApkFile(ctx, remoteCode);
        try {
            json.put("installedVersionCode", installedCode);
            json.put("installedVersionName", getInstalledVersionName(ctx));
            json.put("remoteVersionCode", remoteCode);
            json.put("remoteVersionName", p.getString(KEY_REMOTE_NAME, getInstalledVersionName(ctx)));
            json.put("releaseNotes", p.getString(KEY_RELEASE_NOTES, ""));
            json.put("updateAvailable", remoteCode > installedCode);
            json.put("downloaded", readyApk != null);
            json.put("downloading", BUSY.get());
            json.put("canInstallPackages", canInstallPackages(ctx));
            json.put("autoUpdateEnabled", p.getBoolean(KEY_AUTO_UPDATE, true));
            json.put("lastCheckedAt", p.getLong(KEY_LAST_CHECK_MS, 0L));
            json.put("lastError", p.getString(KEY_LAST_ERROR, ""));
        } catch (Exception ignored) {}
        return json;
    }

    private static void notifyWebViewState(Context ctx) {
        MainActivity act = activeActivity.get();
        if (act == null || act.isFinishing() || act.isDestroyed()) return;
        Bridge bridge = act.getBridge();
        if (bridge == null || bridge.getWebView() == null) return;
        String payload = buildStateJson(ctx).toString();
        act.runOnUiThread(() -> {
            if (act.getBridge() != null && act.getBridge().getWebView() != null) {
                act.getBridge().getWebView().evaluateJavascript(
                    "window.__nexusOnAppUpdate && window.__nexusOnAppUpdate(" + payload + ")",
                    null
                );
            }
        });
    }

    static void checkInBackground(Context ctx, boolean force, boolean autoPrompt) {
        Context appCtx = ctx.getApplicationContext();
        SharedPreferences p = prefs(appCtx);
        if (!force && !p.getBoolean(KEY_AUTO_UPDATE, true)) return;

        long now = System.currentTimeMillis();
        long throttle = autoPrompt ? FOREGROUND_THROTTLE_MS : BACKGROUND_THROTTLE_MS;
        if (!force && now - p.getLong(KEY_LAST_CHECK_MS, 0L) < throttle) {
            // Even when throttled, if an APK update was already downloaded and never prompted in this version, let UI know.
            notifyWebViewState(appCtx);
            return;
        }

        if (!BUSY.compareAndSet(false, true)) return;
        notifyWebViewState(appCtx);

        EXECUTOR.execute(() -> {
            try {
                runCheckAndDownload(appCtx, force, autoPrompt);
            } finally {
                BUSY.set(false);
                notifyWebViewState(appCtx);
            }
        });
    }

    private static void runCheckAndDownload(Context appCtx, boolean force, boolean autoPrompt) {
        SharedPreferences p = prefs(appCtx);
        String apiBase = NotificationHelper.resolveApiBase(appCtx);
        HttpURLConnection conn = null;
        try {
            URL url = new URL(apiBase + "/mobile/version");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(10_000);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            p.edit().putLong(KEY_LAST_CHECK_MS, System.currentTimeMillis()).apply();
            if (code == 429) {
                p.edit().putString(KEY_LAST_ERROR, "").apply();
                Log.w(TAG, "Update check deferred (HTTP 429)");
                return;
            }
            if (code < 200 || code >= 300) {
                if (force) p.edit().putString(KEY_LAST_ERROR, "Update check failed (HTTP " + code + ")").apply();
                return;
            }

            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }

            JSONObject meta = new JSONObject(sb.toString());
            long installedCode = getInstalledVersionCode(appCtx);
            long remoteCode = meta.optLong("versionCode", installedCode);
            String remoteName = meta.optString("versionName", getInstalledVersionName(appCtx));
            String releaseNotes = meta.optString("releaseNotes", "");
            String apkUrl = meta.optString("apkUrl", apiBase.replaceAll("/api$", "") + "/downloads/NEXUS-LMS.apk");

            p.edit()
                .putLong(KEY_REMOTE_CODE, remoteCode)
                .putString(KEY_REMOTE_NAME, remoteName)
                .putString(KEY_RELEASE_NOTES, releaseNotes)
                .putString(KEY_APK_URL, apkUrl)
                .putString(KEY_LAST_ERROR, "")
                .apply();

            cleanupOldApks(appCtx, remoteCode);

            if (remoteCode <= installedCode) {
                p.edit().putBoolean(KEY_PENDING_INSTALL_ON_RESUME, false).apply();
                return;
            }

            File ready = downloadedApkFile(appCtx, remoteCode);
            if (ready == null) {
                ready = downloadApk(appCtx, apkUrl, remoteCode);
            }
            if (ready == null) {
                return;
            }

            if (p.getLong(KEY_NOTIFIED_CODE, 0L) < remoteCode) {
                p.edit().putLong(KEY_NOTIFIED_CODE, remoteCode).apply();
                postUpdateReadyNotification(appCtx, remoteName);
            }

            MainActivity act = activeActivity.get();
            boolean shouldPrompt = force || (autoPrompt && p.getLong(KEY_PROMPTED_CODE, 0L) < remoteCode);
            if (shouldPrompt && act != null && !act.isFinishing() && !act.isDestroyed()) {
                p.edit().putLong(KEY_PROMPTED_CODE, remoteCode).apply();
                File finalApk = ready;
                act.runOnUiThread(() -> launchInstaller(act, finalApk, force));
            }
        } catch (Exception e) {
            Log.w(TAG, "Auto-update check failed: " + e.getMessage());
            if (force) {
                p.edit().putString(KEY_LAST_ERROR, "Unable to reach update server").apply();
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static File downloadApk(Context appCtx, String apkUrl, long remoteCode) {
        HttpURLConnection conn = null;
        File dir = updatesDir(appCtx);
        File tempFile = new File(dir, "NEXUS-LMS-" + remoteCode + ".apk.part");
        File targetFile = new File(dir, "NEXUS-LMS-" + remoteCode + ".apk");
        try {
            URL url = new URL(apkUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(120_000);
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                prefs(appCtx).edit().putString(KEY_LAST_ERROR, "APK download failed (HTTP " + code + ")").apply();
                return null;
            }

            try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(tempFile)) {
                byte[] buf = new byte[32_768];
                int read;
                while ((read = in.read(buf)) != -1) {
                    out.write(buf, 0, read);
                }
                out.flush();
            }
            if (tempFile.length() < 100_000L) {
                //noinspection ResultOfMethodCallIgnored
                tempFile.delete();
                prefs(appCtx).edit().putString(KEY_LAST_ERROR, "Downloaded APK file was incomplete").apply();
                return null;
            }
            if (targetFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                targetFile.delete();
            }
            if (!tempFile.renameTo(targetFile)) {
                prefs(appCtx).edit().putString(KEY_LAST_ERROR, "Could not prepare APK installer").apply();
                return null;
            }
            prefs(appCtx).edit().putString(KEY_LAST_ERROR, "").apply();
            return targetFile;
        } catch (Exception e) {
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
            prefs(appCtx).edit().putString(KEY_LAST_ERROR, "Download interrupted: " + e.getMessage()).apply();
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void postUpdateReadyNotification(Context ctx, String remoteName) {
        if (!NotificationHelper.isNotificationsGranted(ctx)) return;
        NotificationHelper.ensureChannel(ctx);
        Intent intent = new Intent(ctx, MainActivity.class)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("openRoute", "/install-update");
        PendingIntent pendingIntent = PendingIntent.getActivity(
            ctx,
            UPDATE_NOTIF_ID,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, NotificationHelper.CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("NEXUS LMS Update Ready (v" + remoteName + ")")
            .setContentText("A newer version of NEXUS LMS was downloaded automatically. Tap to install now.")
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH);
        try {
            NotificationManagerCompat.from(ctx).notify(UPDATE_NOTIF_ID, builder.build());
        } catch (SecurityException ignored) {}
    }

    static boolean installReadyOrRequest(Activity activity) {
        Context appCtx = activity.getApplicationContext();
        long remoteCode = prefs(appCtx).getLong(KEY_REMOTE_CODE, getInstalledVersionCode(appCtx));
        File apk = downloadedApkFile(appCtx, remoteCode);
        if (apk == null) {
            checkInBackground(appCtx, true, true);
            return false;
        }
        return launchInstaller(activity, apk, true);
    }

    static void resumePendingInstallIfPermitted(MainActivity activity) {
        Context appCtx = activity.getApplicationContext();
        SharedPreferences p = prefs(appCtx);
        if (!p.getBoolean(KEY_PENDING_INSTALL_ON_RESUME, false)) return;
        if (!canInstallPackages(appCtx)) return;
        p.edit().putBoolean(KEY_PENDING_INSTALL_ON_RESUME, false).apply();
        long remoteCode = p.getLong(KEY_REMOTE_CODE, getInstalledVersionCode(appCtx));
        File apk = downloadedApkFile(appCtx, remoteCode);
        if (apk != null) {
            launchInstaller(activity, apk, true);
        }
    }

    private static boolean launchInstaller(Activity activity, File apkFile, boolean requestPermIfMissing) {
        Context appCtx = activity.getApplicationContext();
        if (!canInstallPackages(appCtx)) {
            if (requestPermIfMissing && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                prefs(appCtx).edit().putBoolean(KEY_PENDING_INSTALL_ON_RESUME, true).apply();
                try {
                    Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)
                        .setData(Uri.parse("package:" + activity.getPackageName()));
                    activity.startActivity(permIntent);
                } catch (Exception e) {
                    Log.w(TAG, "Unable to open unknown sources settings: " + e.getMessage());
                }
            }
            notifyWebViewState(appCtx);
            return false;
        }

        try {
            Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", apkFile);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(uri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(install);
            return true;
        } catch (Exception e) {
            prefs(appCtx).edit().putString(KEY_LAST_ERROR, "Could not start package installer").apply();
            notifyWebViewState(appCtx);
            return false;
        }
    }
}
