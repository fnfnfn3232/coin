#!/usr/bin/env bash
set -u

adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
status=0
gradle --no-daemon :app:connectedDebugAndroidTest || status=$?
mkdir -p ../android-screenshots
adb shell dumpsys window > ../android-screenshots/windows.txt
adb logcat -d -t 1500 > ../android-screenshots/logcat.txt
adb logcat -b crash -d > ../android-screenshots/crashes.txt
adb logcat -d -s System.out:I TestRunner:I ActivityManager:I > ../android-screenshots/reliability-logcat.txt
adb logcat -d -s NotificationService:I NotificationManager:I > ../android-screenshots/notifications-logcat.txt
adb pull /sdcard/Pictures/BlockscopeTests ../android-screenshots || true
exit "$status"
