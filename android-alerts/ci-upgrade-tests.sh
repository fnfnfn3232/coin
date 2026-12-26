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
api=$(adb shell getprop ro.build.version.sdk | tr -d '\r')
if test "$api" -ge 34; then
    adb shell appops set live.blockscope.alerts USE_FULL_SCREEN_INTENT allow
fi
adb shell am instrument -w -r -e class live.blockscope.alerts.UpgradeCompatibilityTest#seedPreviousVersion -e upgradeStage seed live.blockscope.alerts.test/androidx.test.runner.AndroidJUnitRunner | tee "$directory/seed.txt"
grep -q 'OK (1 test)' "$directory/seed.txt"
adb shell am force-stop live.blockscope.alerts
python -c 'import subprocess,xml.etree.ElementTree as E,json; root=E.fromstring(subprocess.check_output(["adb","shell","run-as","live.blockscope.alerts","cat","shared_prefs/native-alerts.xml"])); print(json.dumps({x.attrib["name"]:x.attrib.get("value") for x in root if x.attrib.get("name") in ["listings","chains","updates","largePopup","lockPopup","preview"]}))' > "$directory/seed-flags.json"
adb install -r "$new"
if test "$api" -ge 34; then
    adb shell pm grant live.blockscope.alerts android.permission.POST_NOTIFICATIONS
fi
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
if test "$api" -ge 34; then
    # Boot permission synchronization can undo a raw app-op change. Inject loss after boot.
    # This affects only the disposable emulator, never the owner's phone.
    adb shell am force-stop live.blockscope.alerts
    adb shell pm grant live.blockscope.alerts android.permission.POST_NOTIFICATIONS
    adb shell appops set live.blockscope.alerts USE_FULL_SCREEN_INTENT deny
fi
adb shell am instrument -w -r -e class live.blockscope.alerts.UpgradeCompatibilityTest#verifyInstalledUpgrade -e upgradeStage verify live.blockscope.alerts.test/androidx.test.runner.AndroidJUnitRunner | tee "$directory/verify.txt"
grep -q 'OK (1 test)' "$directory/verify.txt"
adb logcat -d -t 1000 > "$directory/logcat.txt"
