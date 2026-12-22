package edu.giet.nexuslms;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;

final class NotificationHelper {

    private static final String TAG = "NexusNotifSync";
    static final String PREFS = "nexus_mobile_prefs";
    static final String CHANNEL_ID = "nexus_academic_v2";
    private static final String WORK_NAME = "nexus_notif_periodic_sync";
    private static final String KEY_USER_ID = "notifUserId";
    private static final String KEY_TOKEN = "notifToken";
    private static final String KEY_API_BASE = "notifApiBase";
    private static final String KEY_SEEN_IDS = "notifSeenIds";
    private static final String KEY_BACKOFF_UNTIL = "notifBackoffUntilMs";
    static final String DEFAULT_API_BASE = "https://api.nexusgpoly.in/api";
    private static final long ALARM_INTERVAL_MS = 180_000L;
    private static final int ALARM_REQ_CODE = 4401;

    static String resolveApiBase(Context context) {
        String apiBase = prefs(context).getString(KEY_API_BASE, DEFAULT_API_BASE);
        if (apiBase == null
            || !apiBase.startsWith("https://")
            || apiBase.contains("lms.gietpoly.in")
            || apiBase.equals("https://nexusgpoly.in/api")
            || apiBase.equals("https://nexusgpoly.in/api/")) {
            apiBase = DEFAULT_API_BASE;
            prefs(context).edit().putString(KEY_API_BASE, DEFAULT_API_BASE).apply();
        }
        return apiBase.replaceAll("/+$", "");
    }

    private NotificationHelper() {}

    static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Academic & Verification Alerts",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Academic notices, urgent alerts, physical notebook updates, and results");
            channel.enableVibration(true);
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
        }
    }

    static boolean isNotificationsGranted(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return NotificationManagerCompat.from(context).areNotificationsEnabled();
        }
        return ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean postNotification(Context context, String uniqueKey, String title, String body) {
        if (!isNotificationsGranted(context)) return false;
        ensureChannel(context);
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("openRoute", "/notices");
        int notifId = uniqueKey != null && !uniqueKey.isEmpty()
            ? (uniqueKey.hashCode() & 0x7fffffff)
            : (int) (System.currentTimeMillis() & 0x7fffffff);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            notifId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title != null && !title.isEmpty() ? title : "NEXUS LMS")
            .setContentText(body != null ? body : "")
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body != null ? body : ""))
            .setContentIntent(pendingIntent)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH);
        try {
            NotificationManagerCompat.from(context).notify(notifId, builder.build());
            return true;
        } catch (SecurityException ignored) {
            return false;
        }
    }

    static void saveSession(Context context, String userId, String token, String apiBase, String seenIdsJson) {
        String cleanBase = apiBase != null
            && apiBase.startsWith("https://")
            && !apiBase.contains("lms.gietpoly.in")
            && !apiBase.equals("https://nexusgpoly.in/api")
            && !apiBase.equals("https://nexusgpoly.in/api/")
            ? apiBase.replaceAll("/+$", "")
            : DEFAULT_API_BASE;
        prefs(context).edit()
            .putString(KEY_USER_ID, userId != null ? userId : "")
            .putString(KEY_TOKEN, token != null ? token : "")
            .putString(KEY_API_BASE, cleanBase)
            .apply();
        mergeSeenIdsJson(context, seenIdsJson);
        scheduleAll(context);
    }

    static void mergeSeenIdsJson(Context context, String seenIdsJson) {
        if (seenIdsJson == null || seenIdsJson.isEmpty()) return;
        try {
            JSONArray incoming = new JSONArray(seenIdsJson);
            Set<String> merged = new LinkedHashSet<>(readSeenIds(context));
            for (int i = 0; i < incoming.length(); i++) {
                String id = incoming.optString(i, "");
                if (!id.isEmpty()) merged.add(id);
            }
            writeSeenIds(context, merged);
        } catch (Exception ignored) {}
    }

    static void clearSession(Context context) {
        prefs(context).edit()
            .remove(KEY_USER_ID)
            .remove(KEY_TOKEN)
            .remove(KEY_SEEN_IDS)
            .apply();
        cancelAll(context);
    }

    static boolean hasSession(Context context) {
        String token = prefs(context).getString(KEY_TOKEN, "");
        return token != null && !token.isEmpty();
    }

    static void scheduleIfAuthenticated(Context context) {
        if (hasSession(context)) {
            scheduleAll(context);
        }
    }

    static void scheduleAll(Context context) {
        if (!hasSession(context)) return;
        Context appCtx = context.getApplicationContext();
        try {
            Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
            PeriodicWorkRequest work = new PeriodicWorkRequest.Builder(
                NotificationSyncWorker.class,
                15,
                TimeUnit.MINUTES
            ).setConstraints(constraints).build();
            WorkManager.getInstance(appCtx).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                work
            );
        } catch (Exception e) {
            Log.w(TAG, "WorkManager schedule failed: " + e.getMessage());
        }
        scheduleNextAlarm(appCtx);
    }

    static void scheduleNextAlarm(Context context) {
        if (!hasSession(context)) return;
        Context appCtx = context.getApplicationContext();
        AlarmManager am = (AlarmManager) appCtx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = alarmIntent(appCtx);
        long backoffUntil = prefs(appCtx).getLong(KEY_BACKOFF_UNTIL, 0L);
        long delayMs = Math.max(ALARM_INTERVAL_MS, backoffUntil - System.currentTimeMillis());
        long triggerAt = SystemClock.elapsedRealtime() + delayMs;
        am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
    }

    static void cancelAll(Context context) {
        Context appCtx = context.getApplicationContext();
        try {
            WorkManager.getInstance(appCtx).cancelUniqueWork(WORK_NAME);
        } catch (Exception ignored) {}
        AlarmManager am = (AlarmManager) appCtx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            am.cancel(alarmIntent(appCtx));
        }
    }

    private static PendingIntent alarmIntent(Context appCtx) {
        Intent intent = new Intent(appCtx, NotificationSyncReceiver.class)
            .setAction("edu.giet.nexuslms.ACTION_SYNC_NOTIFICATIONS");
        return PendingIntent.getBroadcast(
            appCtx,
            ALARM_REQ_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static List<String> readSeenIds(Context context) {
        String raw = prefs(context).getString(KEY_SEEN_IDS, "[]");
        List<String> list = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String id = arr.optString(i, "");
                if (!id.isEmpty()) list.add(id);
            }
        } catch (Exception ignored) {}
        return list;
    }

    private static void writeSeenIds(Context context, Set<String> ids) {
        List<String> list = new ArrayList<>(ids);
        if (list.size() > 200) {
            list = list.subList(list.size() - 200, list.size());
        }
        JSONArray out = new JSONArray();
        for (String id : list) out.put(id);
        prefs(context).edit().putString(KEY_SEEN_IDS, out.toString()).apply();
    }

    private static String formatKindLabel(String kind) {
        if (kind == null || kind.isEmpty()) return "Academic Notice";
        String[] parts = kind.toLowerCase(Locale.US).split("_");
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (p.isEmpty()) continue;
            if (sb.length() > 0) sb.append(' ');
            sb.append(Character.toUpperCase(p.charAt(0))).append(p.substring(1));
        }
        return sb.length() > 0 ? sb.toString() : "Academic Notice";
    }

    static synchronized int fetchAndDispatch(Context context) {
        SharedPreferences p = prefs(context);
        String token = p.getString(KEY_TOKEN, "");
        if (token == null || token.isEmpty()) return 0;
        if (!isNotificationsGranted(context)) return 0;
        if (System.currentTimeMillis() < p.getLong(KEY_BACKOFF_UNTIL, 0L)) return 0;

        String apiBase = resolveApiBase(context);

        HttpURLConnection conn = null;
        try {
            URL url = new URL(apiBase + "/notifications/device-feed");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(10_000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code == 401 || code == 403) {
                Log.i(TAG, "Notification feed unauthorized (" + code + "); clearing session");
                clearSession(context);
                return 0;
            }
            if (code == 429) {
                long retryMs = 600_000L;
                String retryHeader = conn.getHeaderField("Retry-After");
                if (retryHeader != null) {
                    try {
                        long secs = Long.parseLong(retryHeader.trim());
                        if (secs > 0) retryMs = Math.max(60_000L, Math.min(3_600_000L, secs * 1000L));
                    } catch (NumberFormatException ignored) {}
                }
                p.edit().putLong(KEY_BACKOFF_UNTIL, System.currentTimeMillis() + retryMs).apply();
                Log.w(TAG, "Notification feed rate-limited (429); backing off for " + (retryMs / 1000L) + "s");
                return 0;
            }
            if (code < 200 || code >= 300) {
                Log.w(TAG, "Notification feed returned HTTP " + code);
                return 0;
            }
            p.edit().remove(KEY_BACKOFF_UNTIL).apply();
            AppUpdateHelper.checkInBackground(context, false, false);

            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }

            JSONArray items = new JSONArray(sb.toString());
            Set<String> seen = new LinkedHashSet<>(readSeenIds(context));
            int postedCount = 0;
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if (id.isEmpty() || seen.contains(id)) continue;
                String kindLabel = formatKindLabel(item.optString("kind", "ACADEMIC_NOTICE"));
                String title = kindLabel + ": " + item.optString("title", "Update");
                String message = item.optString("message", "");
                if (postNotification(context, id, title, message)) {
                    seen.add(id);
                    postedCount++;
                }
            }
            if (postedCount > 0) {
                writeSeenIds(context, seen);
                Log.i(TAG, "Dispatched " + postedCount + " background notification(s)");
            }
            return postedCount;
        } catch (Exception e) {
            Log.w(TAG, "Background notification check failed: " + e.getMessage());
            return 0;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
