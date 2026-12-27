package live.blockscope.alerts;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class AlertRestartReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent == null ? "" : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        AppInstaller.reconcile(context);
        DisplayHealth.check(context); DisplayHealthWorker.schedule(context);
        DeliveryWorker.reconcile(context);
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) RegistrationWorker.enqueue(context);
        else RegistrationWorker.reconcile(context);
        RecoveryWorker.schedule(context); RecoveryWorker.enqueue(context);
    }
}
