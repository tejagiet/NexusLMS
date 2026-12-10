package edu.giet.nexuslms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class NotificationSyncReceiver extends BroadcastReceiver {

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        final Context appCtx = context.getApplicationContext();
        final PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            try {
                NotificationHelper.fetchAndDispatch(appCtx);
                NotificationHelper.scheduleNextAlarm(appCtx);
            } finally {
                pendingResult.finish();
            }
        });
    }
}
