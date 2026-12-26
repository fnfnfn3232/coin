# Update-Time Full-Screen Permission Investigation

## Established

- The owner reports full-screen special access becomes denied after overwrite updates on a Galaxy S23, while manually allowing it restores screen-off display. App popup consent and Android's separate special access are different settings.
- Through 1.0.13, `MainActivity.installUpdate` verified the APK then delegated it with `ACTION_VIEW` and a narrow FileProvider URI. That path did not create an app-owned installation session or express any full-screen permission-state preference.
- Previous upgrade compatibility tests used `adb install -r`. They verified data continuity and simulated permission-loss warnings, not the real in-app/system-installer path.
- Android permits installers to express a `USE_FULL_SCREEN_INTENT` state using the public `SessionParams.setPermissionState` API. Default expresses no preference; device policy decides. This is not a guarantee that every OEM will preserve an explicit installer preference.

## Not Established

No before/after package-manager logs from the actual S23 have been captured. The specific installer, permission controller, user flags, Samsung security component or policy responsible for clearing the owner's grant is therefore not proven. Neither an emulator pass nor the lack of an explicit session preference proves a Samsung defect or a complete fix.

## Scoped Change And Evidence

1.0.14 creates a user-confirmed, permission-neutral session on API 34+ (`PERMISSION_STATE_DEFAULT`, never GRANTED/DENIED), refuses a change detected before handoff, and retains cryptographic APK/package/version validation. A fixed grant snapshot was rejected during review because it could overwrite a newer user choice after the separate native confirmation window opened. Default leaves policy to Android/OEM rather than forcing permission. The app controls its own session instead of delegating its creation to another installer. It records safe before/after grant and install-source diagnostics and retains independent permission-loss warnings. The device matrix tests the actual MainActivity install-button/system-confirmation path, including a legacy-path comparison, both initial grant states, and changes in either direction after handoff. Check the matching workflow artifacts for actual results; no owner-phone push or fault injection is part of CI.

An update from 1.0.13 to this version still uses the old initiating app's installation code. The new path only operates on the following update. If the S23 still resets permission on that following update, the safe diagnostic report identifies the path, observed grant transition and installing/initiating packages; further Samsung-specific diagnosis is then necessary. Do not force permissions, impersonate calls/alarms, bypass Play Protect, or uninstall the owner's app.

## Official References

- [Android full-screen intent limits](https://source.android.com/docs/core/permissions/fsi-limits)
- [Session permission state](https://developer.android.com/reference/android/content/pm/PackageInstaller.SessionParams#setPermissionState(java.lang.String,%20int))
- [Session commit and user confirmation](https://developer.android.com/reference/android/content/pm/PackageInstaller.Session#commit(android.content.IntentSender))
