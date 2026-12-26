# Update-Time Full-Screen Permission Investigation

## Established

- The owner reports full-screen special access becomes denied after overwrite updates on a Galaxy S23, while manually allowing it restores screen-off display. App popup consent and Android's separate special access are different settings.
- Through 1.0.13, `MainActivity.installUpdate` verified the APK then delegated it with `ACTION_VIEW` and a narrow FileProvider URI. That path did not create an app-owned installation session or express any full-screen permission-state preference.
- Previous upgrade compatibility tests used `adb install -r`. They verified data continuity and simulated permission-loss warnings, not the real in-app/system-installer path.
- Android permits installers to express a `USE_FULL_SCREEN_INTENT` state using the public `SessionParams.setPermissionState` API. Default expresses no preference; device policy decides. This is not a guarantee that every OEM will preserve an explicit installer preference.
- AOSP's ordinary content-URI APK installer explicitly sets `USE_FULL_SCREEN_INTENT` to `PERMISSION_STATE_DENIED` in both `InstallStaging.createSessionParams()` and v2 `InstallRepository.createSessionParams()`. Neither factory exempts updates. The caller-owned session path avoids creating those delegated staging parameters. In the public framework implementation, DEFAULT removes the permission-state override rather than replaying a grant or denial.
- The same update-time access loss was reproduced through the actual old installation path on both API 35 and 37. The permission-neutral caller-owned path preserved existing access on both platforms.

## Not Established

The delegated-installer denial mechanism and matching failure are established in AOSP source and emulator installation evidence. No before/after package-manager logs from the actual S23 have been captured, so the exact shipped Samsung implementation has not been inspected. This is not evidence of a Samsung defect, nor a guarantee about all Samsung permission policies, Doze states or physical-device delivery.

## Scoped Change And Evidence

1.0.14 creates a user-confirmed, permission-neutral session on API 34+ (`PERMISSION_STATE_DEFAULT`, never GRANTED/DENIED), refuses a change detected before handoff, and retains cryptographic APK/package/version validation. A fixed grant snapshot was rejected during review because it could overwrite a newer user choice after the separate native confirmation window opened. Default leaves policy to Android/OEM rather than forcing permission. The app controls its own session instead of delegating its creation to another installer. It records safe before/after grant and install-source diagnostics and retains independent permission-loss warnings. The device matrix tests the actual MainActivity install-button/system-confirmation path, including a legacy-path comparison, both initial grant states, and changes in either direction after handoff. Check the matching workflow artifacts for actual results; no owner-phone push or fault injection is part of CI.

An update from 1.0.13 to this version still uses the old initiating app's installation code. The new path only operates on the following update. If the S23 still resets permission on that following update, the safe diagnostic report identifies the path, observed grant transition and installing/initiating packages; further Samsung-specific diagnosis is then necessary. Do not force permissions, impersonate calls/alarms, bypass Play Protect, or uninstall the owner's app.

## Verified Results

[Release-gating run 51999242105](https://github.com/fnfnfn3232/coin/actions/runs/51999242105) passed for code commit `2216252`:

| Real installation scenario | API 35 | API 37 |
| --- | --- | --- |
| Former APK delegation, initially allowed | Allowed -> denied (failure reproduced) | Allowed -> denied (failure reproduced) |
| Neutral session, initially allowed | Allowed -> allowed | Allowed -> allowed |
| Neutral session, initially denied | Denied -> denied | Denied -> denied |
| User revokes after native confirmation handoff | New denial retained | New denial retained |
| User grants after native confirmation handoff | New allowance retained | New allowance retained |

All ten actual installations retained synthetic pairing, settings, history and deduplication. The separate overwrite/reboot compatibility checks passed on API 26 and 35. API 35/36 screen/reliability suites each reported 45 methods, zero failures and five intentional staged-test skips (40 executed passes each). Unit tests, lint, release package/signing checks and 17 mocked native-server/update tests passed. No real owner-device alert or production fault was injected. Cancellation creation/commit guards were statically reviewed; deterministic concurrent interleaving coverage remains limited.

Version `1.0.14` / code `15` was published through the existing private update route. APK SHA-256: `a8b62a3b89eec705e52d1f888faf41be9780a2c5dadcd8b3fe54f564dd062716`. Existing package and signing identity are unchanged. The final publish log confirmed the same version code and hash.

## Official References

- [Android full-screen intent limits](https://source.android.com/docs/core/permissions/fsi-limits)
- [Session permission state](https://developer.android.com/reference/android/content/pm/PackageInstaller.SessionParams#setPermissionState(java.lang.String,%20int))
- [Session commit and user confirmation](https://developer.android.com/reference/android/content/pm/PackageInstaller.Session#commit(android.content.IntentSender))
- [AOSP delegated staging denial](https://android.googlesource.com/platform/frameworks/base/+/master/packages/PackageInstaller/src/com/android/packageinstaller/InstallStaging.java)
- [AOSP v2 delegated staging denial](https://android.googlesource.com/platform/frameworks/base/+/main/packages/PackageInstaller/src/com/android/packageinstaller/v2/model/InstallRepository.kt)
- [AOSP DEFAULT removes the override](https://android.googlesource.com/platform/frameworks/base/+/main/core/java/android/content/pm/PackageInstaller.java)
