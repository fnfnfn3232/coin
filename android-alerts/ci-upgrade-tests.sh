#!/usr/bin/env bash
set -eu

directory="../upgrade-evidence"
mkdir -p "$directory"
old="../upgrade-baseline/android-alerts/app/build/outputs/apk/debug/app-debug.apk"
new="app/build/outputs/apk/debug/app-debug.apk"
tests="app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk"

adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
adb install -r "$old"
adb install -r -t "$tests"
adb shell am instrument -w -r -e class live.blockscope.alerts.UpgradeCompatibilityTest#seedPreviousVersion -e upgradeStage seed live.blockscope.alerts.test/androidx.test.runner.AndroidJUnitRunner | tee "$directory/seed.txt"
grep -q 'OK (1 test)' "$directory/seed.txt"
adb shell am force-stop live.blockscope.alerts
adb install -r "$new"
adb reboot
adb wait-for-device
booted=0
for attempt in $(seq 1 90); do
    if test "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1"; then booted=1; break; fi
    sleep 2
done
test "$booted" = "1"
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
adb shell am instrument -w -r -e class live.blockscope.alerts.UpgradeCompatibilityTest#verifyInstalledUpgrade -e upgradeStage verify live.blockscope.alerts.test/androidx.test.runner.AndroidJUnitRunner | tee "$directory/verify.txt"
grep -q 'OK (1 test)' "$directory/verify.txt"
adb logcat -d -t 1000 > "$directory/logcat.txt"
