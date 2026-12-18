package edu.giet.nexuslms;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.Bridge;
import java.io.BufferedReader;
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

    private static final String TAG = "NexusAppUpdate";
    private static final String PREFS = "nexus_app_update_prefs";
    private static final String KEY_LAST_CHECK_MS = "lastCheckMs";
    private static final String KEY_REMOTE_CODE = "remoteCode";
    private static final String KEY_REMOTE_NAME = "remoteName";
    private static final String KEY_RELEASE_NOTES = "releaseNotes";
    private static final String KEY_APK_URL = "apkUrl";
    private static final String KEY_NOTIFIED_CODE = "notifiedCode";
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

    static JSONObject buildStateJson(Context ctx) {
        JSONObject json = new JSONObject();
        SharedPreferences p = prefs(ctx);
        long installedCode = getInstalledVersionCode(ctx);
        long remoteCode = p.getLong(KEY_REMOTE_CODE, installedCode);
        boolean updateAvailable = remoteCode > installedCode;
        try {
            json.put("installedVersionCode", installedCode);
            json.put("installedVersionName", getInstalledVersionName(ctx));
            json.put("remoteVersionCode", remoteCode);
            json.put("remoteVersionName", p.getString(KEY_REMOTE_NAME, getInstalledVersionName(ctx)));
            json.put("releaseNotes", p.getString(KEY_RELEASE_NOTES, ""));
            json.put("updateAvailable", updateAvailable);
            json.put("downloaded", updateAvailable);
            json.put("downloading", BUSY.get());
            json.put("canInstallPackages", true);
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

    static void checkInBackground(Context ctx, boolean force, boolean autoNotify) {
        Context appCtx = ctx.getApplicationContext();
        SharedPreferences p = prefs(appCtx);
        if (!force && !p.getBoolean(KEY_AUTO_UPDATE, true)) return;

        long now = System.currentTimeMillis();
        long throttle = autoNotify ? FOREGROUND_THROTTLE_MS : BACKGROUND_THROTTLE_MS;
        if (!force && now - p.getLong(KEY_LAST_CHECK_MS, 0L) < throttle) {
            notifyWebViewState(appCtx);
            return;
        }

        if (!BUSY.compareAndSet(false, true)) return;
        notifyWebViewState(appCtx);

        EXECUTOR.execute(() -> {
            try {
                runVersionCheck(appCtx, force);
            } finally {
                BUSY.set(false);
                notifyWebViewState(appCtx);
            }
        });
    }

    private static void runVersionCheck(Context appCtx, boolean force) {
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

            if (remoteCode > installedCode && p.getLong(KEY_NOTIFIED_CODE, 0L) < remoteCode) {
                p.edit().putLong(KEY_NOTIFIED_CODE, remoteCode).apply();
                postUpdateAvailableNotification(appCtx, remoteName);
            }
        } catch (Exception e) {
            Log.w(TAG, "Version check failed: " + e.getMessage());
            if (force) {
                p.edit().putString(KEY_LAST_ERROR, "Unable to reach update server").apply();
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void postUpdateAvailableNotification(Context ctx, String remoteName) {
        if (!NotificationHelper.isNotificationsGranted(ctx)) return;
        NotificationHelper.ensureChannel(ctx);
        Intent intent = new Intent(ctx, MainActivity.class)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("openRoute", "/updates");
        PendingIntent pendingIntent = PendingIntent.getActivity(
            ctx,
            UPDATE_NOTIF_ID,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, NotificationHelper.CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("NEXUS LMS v" + remoteName + " Available")
            .setContentText("Tap to open App Updates and download the latest verified release.")
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH);
        try {
            NotificationManagerCompat.from(ctx).notify(UPDATE_NOTIF_ID, builder.build());
        } catch (SecurityException ignored) {}
    }

    static boolean openUpdateDownload(Activity activity) {
        Context appCtx = activity.getApplicationContext();
        String apiBase = NotificationHelper.resolveApiBase(appCtx);
        String fallback = apiBase.replaceAll("/api$", "") + "/downloads/NEXUS-LMS.apk";
        String apkUrl = prefs(appCtx).getString(KEY_APK_URL, fallback);
        if (apkUrl == null || !apkUrl.startsWith("https://")) apkUrl = fallback;
        try {
            Intent browser = new Intent(Intent.ACTION_VIEW, Uri.parse(apkUrl));
            browser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(browser);
            return true;
        } catch (Exception e) {
            prefs(appCtx).edit().putString(KEY_LAST_ERROR, "Unable to open browser download").apply();
            notifyWebViewState(appCtx);
            return false;
        }
    }
}
