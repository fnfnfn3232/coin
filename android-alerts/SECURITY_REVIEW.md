# App Review: 1.0.9

Scope: Android app source, manifest, update publication boundary and resolved runtime dependency inventory. This is a code review and regression check, not a guarantee of absence of vulnerabilities or a penetration test of the owner's phone.

## Fixes

- An install click no longer gets silently ignored because background synchronization is busy. File verification is isolated from potentially slow network work and does not launch an installer after the activity leaves the foreground.
- Pairing/clear/registration acknowledgment are guarded atomically. A pending unacknowledged registration is reconciled after process restart without resetting user settings.
- Old verification failures cannot erase the metadata of a newer ready APK. Update request ordering and completion prompts no longer depend on wall-clock direction. Identical WorkInfo emissions do not repeatedly rebuild the UI.
- Actual FCM receipt is distinguished from Android notification posting. Channel-blocked, permission-blocked and expired notifications are not reported as posted. OS posting does not prove visible display or user attention.
- Malformed external intent extras are rejected without crashing the activity or deleting history. Release verification rejects a debuggable APK or an unexpected minimum SDK, in addition to checking the established signer and package.

- Serialized registration requests no longer discard a preference or token change arriving during an active request. Acknowledged revisions coalesce queued requests without hiding a newer change. Session checks prevent a previous device pairing from acknowledging a new pairing.
- Unauthorized registration and update downloads stop retrying as ordinary network failures.
- JSON response bodies have an elapsed read limit as well as a size limit. Requests avoid HTTP caching; redirects remain disabled. Interrupted downloads remove partial files.
- Update completion, actual installation and failure remain distinct. Explicit installation prompts only follow user-requested checks or notification opens, and the inline button stays next to the check control.
- Destroyed activities no longer rebuild their detached views during background callbacks.

## Boundaries Retained

- Device credentials use Android Keystore-backed authenticated encryption; Firebase service-account private keys are not embedded in the app.
- Cleartext traffic and app data backup are disabled. Push/overlay services and the update FileProvider are not exported. Its sharing scope remains the private update cache only.
- Update installation still verifies the real APK's digest, size, package, increasing version and exact installed signer. UI metadata alone cannot authorize installation.
- Version 1.0.9 adds an explicitly enabled, non-exported lock-screen alert activity via Android notification full-screen intents. Android 14+ special access is granted manually by the owner, not the app. It does not impersonate calls/alarms or claim automatic Play Store eligibility. A separate lock-screen content disclosure is required, and turning off the existing notification preview option also disables full-screen details. Freshness, subscription, notification permission and channel importance are checked before launch and again by the activity. No keyguard bypass or authenticated settings appear on this surface. The ordinary unlock challenge gates the user-requested main-app transition. The window expires within a minute and closes on screen-off. Denied access retains ordinary notifications. The unlocked overlay remains unchanged. No accessibility service, permanent wake lock, exact alarm or automatic permission grant is introduced.
- Telegram, app subscriptions, KRW listing filtering and chain-value thresholds are unchanged.

## Checks

- Unit tests distinguish real/test titles and all update result states.
- Emulator tests cover real/test styling, text contrast in both themes, update prompts and inline controls, false APK metadata rejection, credential storage, registration revisions, non-exported services, backup/cleartext settings, overlays and existing history migration.
- Server regression tests cover native authentication, private release access, signer pinning, rollback/race protection and push isolation.
- The signed build emits `release-runtime.json`. Advisory checks of this inventory are point-in-time checks; absence of a published match is not proof that a dependency is vulnerability-free.
- A separate upgrade matrix installs the pinned 1.0.7 debug app, seeds synthetic state, overwrites it with the current app without uninstalling, reboots, and checks credentials, settings, history and duplicate suppression on Android API 26 and 35. CI debug signing is not confused with the production signing identity; the latter is pinned and checked independently.
- Physical Galaxy S23 push delivery under Doze, force-stop behavior, OEM battery settings and long-duration power use are not established by these emulator tests. No live production alert sends or production fault injection are performed.
- Lock-screen instrumentation checks opt-in defaults, disabled subscriptions, expired/unknown rows, non-exported activity, time-limited/recreated windows, and a local synthetic notification while the emulator is PIN-locked with the display off. Test-only permission grants and synthetic PIN setup apply only to the disposable emulator, never the owner's phone.
