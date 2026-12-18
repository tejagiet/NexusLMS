-keepattributes *Annotation*,JavascriptInterface
-keepclassmembers class edu.giet.nexuslms.MainActivity$NexusDeviceBridge {
    @android.webkit.JavascriptInterface <methods>;
    public *;
}
-keep class edu.giet.nexuslms.NotificationSyncWorker { *; }
-keep class edu.giet.nexuslms.NotificationSyncReceiver { *; }
-keep class edu.giet.nexuslms.NotificationBootReceiver { *; }
-keep class edu.giet.nexuslms.AppUpdateHelper { *; }
-keep class edu.giet.nexuslms.NotificationHelper { *; }
