"""Exercise only ordinary settings switches and system Install/Update confirmation in CI."""
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET


def adb(*args):
    return subprocess.check_output(["adb", *args], timeout=20).decode("utf-8", errors="replace")


def nodes():
    adb("shell", "uiautomator", "dump", "/sdcard/installer-window.xml")
    return list(ET.fromstring(adb("shell", "cat", "/sdcard/installer-window.xml")).iter("node"))


def click(node):
    bounds = [int(n) for n in re.findall(r"\d+", node.attrib["bounds"])]
    assert len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]
    adb("shell", "input", "tap", str((bounds[0] + bounds[2]) // 2), str((bounds[1] + bounds[3]) // 2))


mode = sys.argv[1]
deadline = time.monotonic() + 35
while time.monotonic() < deadline:
    try:
        if mode == "task":
            activities = adb("shell", "dumpsys", "activity", "activities")
            pattern = r"(?:mResumedActivity|topResumedActivity|mTopResumedActivity)\s*[:=]\s*ActivityRecord\{[^}\n]*\bcom\.(?:google\.)?android\.packageinstaller/[^}\n]*\bt(\d+)\b"
            tasks = set(re.findall(pattern, activities))
            if len(tasks) == 1:
                print(tasks.pop())
                break
            time.sleep(0.5)
            continue
        snapshot = nodes()
        if mode == "switch":
            desired = sys.argv[2] == "true"
            choices = [n for n in snapshot if n.get("package") == "com.android.settings" and n.get("checkable") == "true" and n.get("enabled") == "true"]
            if len(choices) == 1:
                if (choices[0].get("checked") == "true") == desired:
                    print("SYSTEM_SETTING_CONFIRMED=" + str(desired))
                    break
                click(choices[0])
        elif mode == "install":
            choices = [n for n in snapshot if n.get("package") in ("com.android.packageinstaller", "com.google.android.packageinstaller", "com.android.permissioncontroller", "com.google.android.permissioncontroller")
                       and n.get("enabled") == "true" and n.get("text", "").strip().lower() in ("install", "update")]
            if len(choices) == 1:
                print("SYSTEM_INSTALLER_CONFIRMED=" + choices[0].get("package", ""))
                click(choices[0])
                break
        else:
            raise ValueError("unsupported CI UI operation")
    except (ET.ParseError, subprocess.SubprocessError):
        pass
    time.sleep(0.5)
else:
    print(adb("shell", "dumpsys", "window", "windows")[-8000:])
    raise SystemExit("Expected system control unavailable; never bypass protection or click Install anyway")
