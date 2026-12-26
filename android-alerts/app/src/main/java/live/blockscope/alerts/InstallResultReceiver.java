package live.blockscope.alerts;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class InstallResultReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        try { AppInstaller.result(context, intent); }
        catch (RuntimeException ignored) { AppInstaller.cancel(context); }
    }
}
