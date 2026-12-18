package edu.giet.nexuslms;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final String PREFS = NotificationHelper.PREFS;
    private static final String DEFAULT_BACK_ACTION = "double_back";
    private static final String DEFAULT_EXIT_MODE = "close";
    private static final int PREF_VERSION = 3;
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
                .putString("exitMode", DEFAULT_EXIT_MODE)
                .putInt("prefVersion", PREF_VERSION)
                .apply();
        }

        NotificationHelper.ensureChannel(this);
        NotificationHelper.scheduleIfAuthenticated(this);
        AppUpdateHelper.attachActivity(this);
        AppUpdateHelper.checkInBackground(this, false, true);
        if ("/updates".equals(getIntent() != null ? getIntent().getStringExtra("openRoute") : null)) {
            final WebView wv = getBridge() != null ? getBridge().getWebView() : null;
            if (wv != null) {
                wv.postDelayed(() -> wv.evaluateJavascript("window.__nexusNavigate && window.__nexusNavigate('/updates')", null), 600);
            }
        }
        applyKeepScreenAwake(prefs().getBoolean("keepScreenAwake", true));
        applyTextScale(prefs().getInt("textScale", 100));
        maybeRequestNotificationPermission();
        maybeRequestBackgroundActivity();

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new NexusDeviceBridge(), "NexusDevice");
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (drawerOpen) {
                    drawerOpen = false;
                    triggerHaptic();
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
                                triggerHaptic();
                                return;
                            }
                            if ("\"missing\"".equals(result) || "\"error\"".equals(result)) {
                                if (webView.canGoBack()) {
                                    triggerHaptic();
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

    private void triggerHaptic() {
        if (!prefs().getBoolean("hapticFeedback", true)) return;
        runOnUiThread(() -> {
            View root = getWindow().getDecorView();
            if (root != null) {
                root.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
            }
        });
    }

    private void performExitOrMinimize() {
        String exitMode = prefs().getString("exitMode", DEFAULT_EXIT_MODE);
        if ("minimize".equals(exitMode)) {
            moveTaskToBack(true);
        } else {
            finish();
        }
    }

    private void handleRootBack() {
        long now = System.currentTimeMillis();
        String sensitivity = prefs().getString("sensitivity", "standard");
        long debounceMs = "relaxed".equals(sensitivity) ? 450L : ("responsive".equals(sensitivity) ? 80L : 250L);
        String backAction = prefs().getString("backAction", DEFAULT_BACK_ACTION);
        String exitMode = prefs().getString("exitMode", DEFAULT_EXIT_MODE);
        String verb = "minimize".equals(exitMode) ? "minimize" : "exit";

        if (!"double_back".equals(backAction) && now - lastRootHandledTime < debounceMs) {
            return;
        }
        lastRootHandledTime = now;

        if ("confirm".equals(backAction)) {
            triggerHaptic();
            new AlertDialog.Builder(MainActivity.this)
                .setTitle("NEXUS LMS")
                .setMessage("Stay in NEXUS LMS, minimize to background, or close app?")
                .setPositiveButton("Minimize", (d, w) -> moveTaskToBack(true))
                .setNeutralButton("Stay", null)
                .setNegativeButton("Exit app", (d, w) -> finish())
                .show();
            return;
        }

        if ("minimize".equals(backAction)) {
            triggerHaptic();
            performExitOrMinimize();
            return;
        }

        long windowMs = "relaxed".equals(sensitivity) ? 2600L : ("responsive".equals(sensitivity) ? 1200L : 1800L);
        if (now - lastBackTime > windowMs) {
            lastBackTime = now;
            triggerHaptic();
            Toast.makeText(MainActivity.this, "Swipe back again to " + verb + " NEXUS LMS", Toast.LENGTH_SHORT).show();
            return;
        }
        lastBackTime = 0L;
        triggerHaptic();
        performExitOrMinimize();
    }

    @Override
    public void onStop() {
        super.onStop();
        NotificationHelper.scheduleIfAuthenticated(this);
    }

    private void applyKeepScreenAwake(boolean enabled) {
        runOnUiThread(() -> {
            if (enabled) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    private void applyTextScale(int scale) {
        int safeScale = Math.max(85, Math.min(130, scale));
        runOnUiThread(() -> {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().getSettings().setTextZoom(safeScale);
            }
        });
    }

    private boolean isNotificationsGranted() {
        return NotificationHelper.isNotificationsGranted(this);
    }

    private boolean isIgnoringBatteryOptimizations() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = getSystemService(PowerManager.class);
        return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
    }

    private void launchBatteryOptimizationPrompt() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                    .setData(Uri.parse("package:" + getPackageName()));
                startActivity(intent);
            } catch (Exception ignored) {
                try {
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                        .setData(Uri.parse("package:" + getPackageName())));
                } catch (Exception ignored2) {}
            }
        });
    }

    private void maybeRequestBackgroundActivity() {
        if (!isIgnoringBatteryOptimizations() && !prefs().getBoolean("askedBgOnce", false)) {
            prefs().edit().putBoolean("askedBgOnce", true).apply();
            launchBatteryOptimizationPrompt();
        }
    }

    private void maybeRequestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !isNotificationsGranted()) {
            if (!prefs().getBoolean("askedNotifOnce", false)) {
                prefs().edit().putBoolean("askedNotifOnce", true).apply();
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIF && getBridge() != null && getBridge().getWebView() != null) {
            boolean granted = isNotificationsGranted();
            runOnUiThread(() -> getBridge().getWebView().evaluateJavascript(
                "window.__nexusOnPermissionResult && window.__nexusOnPermissionResult(" + granted + ")",
                null
            ));
        }
    }

    public class NexusDeviceBridge {
        @JavascriptInterface
        public String getSettings() {
            try {
                JSONObject json = new JSONObject();
                json.put("backAction", prefs().getString("backAction", DEFAULT_BACK_ACTION));
                json.put("exitMode", prefs().getString("exitMode", DEFAULT_EXIT_MODE));
                json.put("sensitivity", prefs().getString("sensitivity", "standard"));
                json.put("keepScreenAwake", prefs().getBoolean("keepScreenAwake", true));
                json.put("hapticFeedback", prefs().getBoolean("hapticFeedback", true));
                json.put("textScale", prefs().getInt("textScale", 100));
                json.put("notificationsGranted", isNotificationsGranted());
                json.put("backgroundAllowed", isIgnoringBatteryOptimizations());
                json.put("sdkInt", Build.VERSION.SDK_INT);
                return json.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void updateSettings(String backAction, String sensitivity, boolean keepScreenAwake, String exitMode, boolean hapticFeedback, int textScale) {
            String safeBack = ("minimize".equals(backAction) || "confirm".equals(backAction)) ? backAction : "double_back";
            String safeSens = ("relaxed".equals(sensitivity) || "responsive".equals(sensitivity)) ? sensitivity : "standard";
            String safeExit = "minimize".equals(exitMode) ? "minimize" : "close";
            int safeScale = Math.max(85, Math.min(130, textScale > 0 ? textScale : 100));
            prefs().edit()
                .putString("backAction", safeBack)
                .putString("sensitivity", safeSens)
                .putString("exitMode", safeExit)
                .putBoolean("keepScreenAwake", keepScreenAwake)
                .putBoolean("hapticFeedback", hapticFeedback)
                .putInt("textScale", safeScale)
                .apply();
            applyKeepScreenAwake(keepScreenAwake);
            applyTextScale(safeScale);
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
        public void exitApp() {
            runOnUiThread(() -> finish());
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
        public boolean requestBackgroundActivityPermission() {
            if (isIgnoringBatteryOptimizations()) return true;
            launchBatteryOptimizationPrompt();
            return isIgnoringBatteryOptimizations();
        }

        @JavascriptInterface
        public boolean showNotification(String title, String body) {
            return NotificationHelper.postNotification(MainActivity.this, null, title, body);
        }

        @JavascriptInterface
        public void syncNotificationSession(String userId, String token, String apiBase, String seenIdsJson) {
            NotificationHelper.saveSession(MainActivity.this, userId, token, apiBase, seenIdsJson);
        }

        @JavascriptInterface
        public void markNotificationsSeen(String seenIdsJson) {
            NotificationHelper.mergeSeenIdsJson(MainActivity.this, seenIdsJson);
        }

        @JavascriptInterface
        public void clearNotificationSession() {
            NotificationHelper.clearSession(MainActivity.this);
        }

        @JavascriptInterface
        public String getUpdateState() {
            return AppUpdateHelper.buildStateJson(MainActivity.this).toString();
        }

        @JavascriptInterface
        public void checkForAppUpdates(boolean force) {
            AppUpdateHelper.checkInBackground(MainActivity.this, force, true);
        }

        @JavascriptInterface
        public boolean installAppUpdate() {
            return AppUpdateHelper.openUpdateDownload(MainActivity.this);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        AppUpdateHelper.attachActivity(this);
        AppUpdateHelper.checkInBackground(this, false, true);
    }

    @Override
    public void onDestroy() {
        AppUpdateHelper.detachActivity(this);
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String openRoute = intent != null ? intent.getStringExtra("openRoute") : null;
        if (("/updates".equals(openRoute) || "/notices".equals(openRoute)) && getBridge() != null && getBridge().getWebView() != null) {
            final String targetRoute = openRoute;
            runOnUiThread(() -> getBridge().getWebView().evaluateJavascript(
                "window.__nexusNavigate && window.__nexusNavigate('" + targetRoute + "')",
                null
            ));
        }
    }
}
