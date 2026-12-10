package edu.giet.nexuslms;

import android.Manifest;
import android.app.AlertDialog;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final String PREFS = "nexus_mobile_prefs";
    private static final String CHANNEL_ID = "nexus_academic";
    private static final String DEFAULT_BACK_ACTION = "double_back";
    private static final int PREF_VERSION = 2;
    private static final int REQ_NOTIF = 1001;

    private volatile boolean drawerOpen = false;
    private long lastBackTime = 0L;
    private long lastRootHandledTime = 0L;

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        if (prefs().getInt("prefVersion", 0) < PREF_VERSION) {
            prefs().edit()
                .putString("backAction", DEFAULT_BACK_ACTION)
                .putInt("prefVersion", PREF_VERSION)
                .apply();
        }

        createNotificationChannel();
        applyKeepScreenAwake(prefs().getBoolean("keepScreenAwake", true));
        maybeRequestNotificationPermission();

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new NexusDeviceBridge(), "NexusDevice");
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (drawerOpen) {
                    drawerOpen = false;
                    runOnUiThread(() -> {
                        if (getBridge() != null && getBridge().getWebView() != null) {
                            getBridge().getWebView().evaluateJavascript("window.__nexusCloseDrawer && window.__nexusCloseDrawer()", null);
                        }
                    });
                    return;
                }

                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null) {
                    webView.evaluateJavascript(
                        "(function(){try{return window.__nexusHandleBack ? window.__nexusHandleBack() : 'missing';}catch(e){return 'error';}})()",
                        result -> {
                            if ("\"handled\"".equals(result)) {
                                return;
                            }
                            if ("\"missing\"".equals(result) || "\"error\"".equals(result)) {
                                if (webView.canGoBack()) {
                                    webView.goBack();
                                    return;
                                }
                            }
                            handleRootBack();
                        }
                    );
                    return;
                }

                handleRootBack();
            }
        });
    }

    private void handleRootBack() {
        long now = System.currentTimeMillis();
        String sensitivity = prefs().getString("sensitivity", "standard");
        long debounceMs = "relaxed".equals(sensitivity) ? 450L : ("responsive".equals(sensitivity) ? 100L : 250L);
        String backAction = prefs().getString("backAction", DEFAULT_BACK_ACTION);

        if (!"double_back".equals(backAction) && now - lastRootHandledTime < debounceMs) {
            return;
        }
        lastRootHandledTime = now;

        if ("confirm".equals(backAction)) {
            new AlertDialog.Builder(MainActivity.this)
                .setTitle("NEXUS LMS")
                .setMessage("Minimize to background or close app?")
                .setPositiveButton("Minimize", (d, w) -> moveTaskToBack(true))
                .setNeutralButton("Stay", null)
                .setNegativeButton("Close app", (d, w) -> finish())
                .show();
            return;
        }

        if ("minimize".equals(backAction)) {
            moveTaskToBack(true);
            return;
        }

        long windowMs = "relaxed".equals(sensitivity) ? 2500L : ("responsive".equals(sensitivity) ? 1200L : 1800L);
        if (now - lastBackTime > windowMs) {
            lastBackTime = now;
            Toast.makeText(MainActivity.this, "Swipe back again to minimize NEXUS LMS", Toast.LENGTH_SHORT).show();
            return;
        }
        lastBackTime = 0L;
        moveTaskToBack(true);
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Academic & Verification Alerts",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            channel.setDescription("Physical notebook updates, announcements, and academic reminders");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
        }
    }

    private void applyKeepScreenAwake(boolean enabled) {
        runOnUiThread(() -> {
            if (enabled) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    private boolean isNotificationsGranted() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return NotificationManagerCompat.from(this).areNotificationsEnabled();
        }
        return ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private void maybeRequestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !isNotificationsGranted()) {
            if (!prefs().getBoolean("askedNotifOnce", false)) {
                prefs().edit().putBoolean("askedNotifOnce", true).apply();
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
            }
        }
    }

    public class NexusDeviceBridge {
        @JavascriptInterface
        public String getSettings() {
            try {
                JSONObject json = new JSONObject();
                json.put("backAction", prefs().getString("backAction", DEFAULT_BACK_ACTION));
                json.put("sensitivity", prefs().getString("sensitivity", "standard"));
                json.put("keepScreenAwake", prefs().getBoolean("keepScreenAwake", true));
                json.put("notificationsGranted", isNotificationsGranted());
                json.put("sdkInt", Build.VERSION.SDK_INT);
                return json.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void updateSettings(String backAction, String sensitivity, boolean keepScreenAwake) {
            String safeBack = ("minimize".equals(backAction) || "confirm".equals(backAction)) ? backAction : "double_back";
            String safeSens = ("relaxed".equals(sensitivity) || "responsive".equals(sensitivity)) ? sensitivity : "standard";
            prefs().edit()
                .putString("backAction", safeBack)
                .putString("sensitivity", safeSens)
                .putBoolean("keepScreenAwake", keepScreenAwake)
                .apply();
            applyKeepScreenAwake(keepScreenAwake);
        }

        @JavascriptInterface
        public void setDrawerOpen(boolean open) {
            drawerOpen = open;
        }

        @JavascriptInterface
        public void minimizeApp() {
            runOnUiThread(() -> moveTaskToBack(true));
        }

        @JavascriptInterface
        public boolean requestNotificationPermission() {
            if (isNotificationsGranted()) return true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                runOnUiThread(() -> {
                    if (ActivityCompat.shouldShowRequestPermissionRationale(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                        || !prefs().getBoolean("askedNotifSettings", false)) {
                        prefs().edit().putBoolean("askedNotifSettings", true).apply();
                        ActivityCompat.requestPermissions(MainActivity.this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
                    } else {
                        Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                        startActivity(intent);
                    }
                });
            } else {
                runOnUiThread(() -> {
                    Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    startActivity(intent);
                });
            }
            return isNotificationsGranted();
        }

        @JavascriptInterface
        public void showNotification(String title, String body) {
            if (!isNotificationsGranted()) return;
            Intent intent = new Intent(MainActivity.this, MainActivity.class)
                .setAction(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra("openRoute", "/notices");
            int reqCode = (int) (System.currentTimeMillis() & 0x7fffffff);
            PendingIntent pendingIntent = PendingIntent.getActivity(
                MainActivity.this,
                reqCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            boolean urgent = title != null && title.startsWith("Urgent");
            NotificationCompat.Builder builder = new NotificationCompat.Builder(MainActivity.this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title != null ? title : "NEXUS LMS")
                .setContentText(body != null ? body : "")
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body != null ? body : ""))
                .setContentIntent(pendingIntent)
                .setAutoCancel(true)
                .setPriority(urgent ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_DEFAULT);
            try {
                NotificationManagerCompat.from(MainActivity.this).notify(reqCode, builder.build());
            } catch (SecurityException ignored) {}
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String openRoute = intent != null ? intent.getStringExtra("openRoute") : null;
        if ("/notices".equals(openRoute) && getBridge() != null && getBridge().getWebView() != null) {
            runOnUiThread(() -> getBridge().getWebView().evaluateJavascript(
                "window.__nexusNavigate && window.__nexusNavigate('/notices')",
                null
            ));
        }
    }
}
