#!/usr/bin/env bash
set -euo pipefail

directory="../installer-evidence"
mkdir -p "$directory"
trap 'adb logcat -d -t 2000 > "$directory/logcat.txt"; adb exec-out screencap -p > "$directory/final-screen.png"' EXIT

# This disposable emulator is offline: synthetic pairing must never reach the live server.
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
for scenario in legacy-allowed session-allowed session-denied; do
    method=${scenario%-*}
    allowed=true
    if test "$scenario" = session-denied; then allowed=false; fi
    # Reset only this disposable CI app to permit another increasing-version installation.
    adb uninstall live.blockscope.alerts >/dev/null 2>&1 || true
    adb install -t app/build/outputs/apk/debug/app-debug.apk
    adb install -r -t app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
    adb shell pm grant live.blockscope.alerts android.permission.POST_NOTIFICATIONS
    adb shell am start -W -a android.settings.MANAGE_UNKNOWN_APP_SOURCES -d package:live.blockscope.alerts
    python ci-installer-ui.py switch true
    adb shell am start -W -a android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT -d package:live.blockscope.alerts
    # Toggle through both states using Settings, not just a raw app-op override.
    if test "$allowed" = true; then python ci-installer-ui.py switch false; else python ci-installer-ui.py switch true; fi
    python ci-installer-ui.py switch "$allowed"
    adb shell input keyevent KEYCODE_HOME
    adb shell appops get live.blockscope.alerts USE_FULL_SCREEN_INTENT > "$directory/$scenario-before-permission.txt"
    adb shell am instrument -w -r -e class live.blockscope.alerts.InstallerTest#stageActualInstaller -e installerStage stage -e installerMethod "$method" -e expectedAllowed "$allowed" live.blockscope.alerts.test/androidx.test.runner.AndroidJUnitRunner | tee "$directory/$scenario-stage.txt"
    grep -q 'OK (1 test)' "$directory/$scenario-stage.txt"
    adb exec-out screencap -p > "$directory/$scenario-system-confirmation.png"
    python ci-installer-ui.py install | tee "$directory/$scenario-confirmation.txt"
    installed=0
    for attempt in $(seq 1 60); do
        if adb shell dumpsys package live.blockscope.alerts | grep -q 'versionCode=100000 '; then installed=1; break; fi
        sleep 1
    done
    test "$installed" = 1
    adb shell appops get live.blockscope.alerts USE_FULL_SCREEN_INTENT > "$directory/$scenario-after-permission.txt"
    adb shell am instrument -w -r -e class live.blockscope.alerts.InstallerTest#verifyActualInstalledPackage -e installerStage verify -e installerMethod "$method" live.blockscope.alerts.test/androidx.test.runner.AndroidJUnitRunner | tee "$directory/$scenario-verify.txt"
    grep -q 'OK (1 test)' "$directory/$scenario-verify.txt"
done
