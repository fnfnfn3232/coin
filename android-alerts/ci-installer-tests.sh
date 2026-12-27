#!/usr/bin/env bash
set -euo pipefail

directory="../installer-evidence"
mkdir -p "$directory"
trap 'adb logcat -d -t 2000 > "$directory/logcat.txt"; adb logcat -d -s ActivityTaskManager:I PackageInstaller:I PackageInstallerSession:I PackageInstallerActivity:I InstallStart:I InstallInstalling:I TestRunner:I System.out:I AndroidRuntime:E > "$directory/installer-logcat.txt"; adb exec-out screencap -p > "$directory/final-screen.png"' EXIT

# This disposable emulator is offline: synthetic pairing must never reach the live server.
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
# A cold emulator's launcher ANR can cover Settings before the app is exercised.
adb shell am force-stop com.google.android.apps.nexuslauncher
adb shell am start -W -a android.intent.action.MAIN -c android.intent.category.HOME
test "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = "$EXPECTED_INSTALLER_API"
for scenario in legacy-allowed session-allowed session-denied session-revoke session-grant; do
    method=${scenario%-*}
    allowed=true
    if test "$scenario" = session-denied || test "$scenario" = session-grant; then allowed=false; fi
    after=$allowed
    # Reset only this disposable CI app to permit another increasing-version installation.
    adb uninstall live.blockscope.alerts >/dev/null 2>&1 || true
    adb install -t app/build/outputs/apk/debug/app-debug.apk
    adb install -r -t app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
    adb shell pm grant live.blockscope.alerts android.permission.POST_NOTIFICATIONS
    # A previous Settings task can retain the uninstalled fixture's UID and show a stale switch.
    adb shell am force-stop com.android.settings
    adb shell am start -W -a android.settings.MANAGE_UNKNOWN_APP_SOURCES -d package:live.blockscope.alerts
    python ci-installer-ui.py switch true
    adb shell am start -W -a android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT -d package:live.blockscope.alerts
    # Toggle through both states using Settings, not just a raw app-op override.
    if test "$allowed" = true; then python ci-installer-ui.py switch false; else python ci-installer-ui.py switch true; fi
    python ci-installer-ui.py switch "$allowed"
    adb shell input keyevent KEYCODE_HOME
    adb shell appops get live.blockscope.alerts USE_FULL_SCREEN_INTENT > "$directory/$scenario-before-permission.txt"
    adb shell appops get live.blockscope.alerts REQUEST_INSTALL_PACKAGES > "$directory/$scenario-before-installer-access.txt"
    adb shell am instrument -w -r -e class live.blockscope.alerts.InstallerTest#stageActualInstaller -e installerStage stage -e installerMethod "$method" -e expectedAllowed "$allowed" live.blockscope.alerts.test/androidx.test.runner.AndroidJUnitRunner | tee "$directory/$scenario-stage.txt"
    grep -q 'OK (1 test)' "$directory/$scenario-stage.txt"
    if test "$scenario" = session-revoke || test "$scenario" = session-grant; then
        adb shell dumpsys activity activities > "$directory/$scenario-before-task.txt"
        installer_task=$(python ci-installer-ui.py task)
        printf '%s\n' "$installer_task" > "$directory/$scenario-system-task.txt"
        if test "$scenario" = session-revoke; then after=false; else after=true; fi
        adb shell am start -W -a android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT -d package:live.blockscope.alerts
        python ci-installer-ui.py switch "$after"
        # Instrumentation force-stops the target and may cancel its PendingIntents.
        # Return to the already-running system task, as a real user would, not a new app token.
        adb shell am task focus "$installer_task"
        adb shell am instrument -w -r -e class live.blockscope.alerts.InstallerTest#verifyNativeConfirmationAfterPermissionChange -e installerStage return -e expectedAfter "$after" live.blockscope.alerts.test/androidx.test.runner.AndroidJUnitRunner | tee "$directory/$scenario-return.txt"
        grep -q 'OK (1 test)' "$directory/$scenario-return.txt"
    fi
    adb exec-out screencap -p > "$directory/$scenario-system-confirmation.png"
    python ci-installer-ui.py install | tee "$directory/$scenario-confirmation.txt"
    installed=0
    for attempt in $(seq 1 60); do
        if adb shell dumpsys package live.blockscope.alerts | grep -q 'versionCode=100000 '; then installed=1; break; fi
        sleep 1
    done
    test "$installed" = 1
    adb shell appops get live.blockscope.alerts USE_FULL_SCREEN_INTENT > "$directory/$scenario-after-permission.txt"
    adb shell am instrument -w -r -e class live.blockscope.alerts.InstallerTest#verifyActualInstalledPackage -e installerStage verify -e installerMethod "$method" -e expectedAfter "$after" live.blockscope.alerts.test/androidx.test.runner.AndroidJUnitRunner | tee "$directory/$scenario-verify.txt"
    grep -q 'OK (1 test)' "$directory/$scenario-verify.txt"
done
