package edu.giet.nexuslms;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

public class NotificationSyncWorker extends Worker {

    public NotificationSyncWorker(@NonNull Context context, @NonNull WorkerParameters workerParams) {
        super(context, workerParams);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context appCtx = getApplicationContext();
        NotificationHelper.fetchAndDispatch(appCtx);
        NotificationHelper.scheduleNextAlarm(appCtx);
        return Result.success();
    }
}
