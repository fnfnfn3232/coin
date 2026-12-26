#!/usr/bin/env bash
set -u

adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
# Cold SDK images can leave their own Pixel Launcher ANR above the test app.
# Restart only that emulator launcher before exercising Blockscope, never the app under test.
adb shell am force-stop com.google.android.apps.nexuslauncher
adb shell am start -W -a android.intent.action.MAIN -c android.intent.category.HOME
status=0
timeout --signal=TERM --kill-after=30s 10m gradle --no-daemon :app:connectedDebugAndroidTest || status=$?
mkdir -p ../android-screenshots
timeout 15s adb shell dumpsys window > ../android-screenshots/windows.txt
timeout 15s adb shell dumpsys activity activities > ../android-screenshots/activities.txt
timeout 15s adb exec-out screencap -p > ../android-screenshots/final-screen.png
timeout 15s adb logcat -d -t 2000 > ../android-screenshots/logcat.txt
timeout 15s adb logcat -b crash -d > ../android-screenshots/crashes.txt
timeout 15s adb logcat -d -s System.out:I TestRunner:I ActivityManager:I ActivityTaskManager:I > ../android-screenshots/reliability-logcat.txt
timeout 15s adb logcat -d -s NotificationService:I NotificationManager:I > ../android-screenshots/notifications-logcat.txt
timeout 30s adb pull /sdcard/Pictures/BlockscopeTests ../android-screenshots || true
exit "$status"
