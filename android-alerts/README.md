# Coin Server Watch for Android

Private Android notification client for the existing Blockscope site. Package: `live.blockscope.alerts`.

The app receives prepared Upbit KRW listing and confirmed chain-stop messages from the existing server. It does not scrape announcements, poll blockchains, contain a Telegram bot token, or ask for trading keys. The server's KRW-only filters, valuation thresholds and halt confirmation policy remain unchanged. Existing Telegram delivery remains enabled.

## First Connection

1. Create a project at https://console.firebase.google.com/. Analytics is not required.
2. Add an Android app with package name `live.blockscope.alerts`. Download `google-services.json`.
3. Enable the Firebase Cloud Messaging HTTP v1 API for this project. Create a dedicated service account with the Firebase Cloud Messaging API Admin role (`roles/firebasecloudmessaging.admin`), then generate its JSON key. Do not upload this key to chat or commit it to this repository.
4. In the site's authenticated administrator panel, open the Android app section. Select the Android configuration and service-account JSON files, then connect Firebase. The account key is encrypted in server storage. The browser clears the file inputs after reading and never stores the files in local/session storage.
5. Generate a one-time connection code. It expires after ten minutes and can pair one device only.
6. Install the signed APK on the Galaxy S23, open the app, choose device connection and enter the code. Allow notification permission.
7. Allow the background push-token registration to complete, then use the administrator's app test button. The phone's local test only checks notification appearance; it does not prove server push delivery.

The app initializes Firebase with the paired project's public Android options. No Firebase service-account private key is built into the APK. Device access is stored encrypted with Android Keystore, is limited to native alert APIs, and can be revoked from the site. Up to five active devices can be paired.

## Private App Updates

Version 1.0.3 adds private in-app updates. Install this version over the existing app once; do not uninstall it. Existing pairing, preferences and history remain intact. Later releases no longer need to be transferred through email.

Paired devices check on opening the app (at most once per hour) and in a network-connected six-hour background job. Android may defer background work. The app downloads a new release to its private cache and checks its size, SHA-256, package name, increasing version code and exact installed signing identity. A separate update notification and an in-app install button appear when ready. The owner can disable automatic checks or run a manual check in Settings. Downloaded versions are verified again immediately before opening the standard Android installer. Only the narrow app-update cache directory is shared through a non-exported FileProvider.

The first in-app installation may require enabling installation from this app in Android settings. The app never disables Play Protect or Samsung security controls, and it does not promise silent installation: the standard system installation confirmation remains under the owner's control.

Version 1.0.6 observes the actual unique WorkManager check in Settings: queued/network wait, checking, downloading, verification, latest, unavailable, retry and error are distinct. The installed version, last queried server version and completion time remain visible next to the check and install buttons. A downloaded APK is explicitly not an installed update. Disabling automatic checks only cancels the periodic trigger, not a manually requested check. Failed checks can be retried without waiting for the background backoff; active downloads remain deduplicated. Old results are not presented as a fresh latest-version check after installing a different build.

Version 1.0.7 renames the display label to Blockscope (Korean: 블록스코프) and uses the blue four-square brand mark. The package and signing identity are unchanged. Real listing alerts use a gold banner, star markers and larger emphasized text; test alerts retain explicit test labels and neutral gray styling. Chain halt alerts use a red banner. The design does not flash or run a permanent animation. A manually requested update offers an explicit install/later dialog after completion; background checks do not interrupt the user. A prominent inline install button also remains directly below the check button. Opening an update notification offers the same dialog, without bypassing APK verification or the Android installer.

Push registration uses a serialized append-or-replace chain and acknowledged request revisions. A setting change or FCM token refresh arriving during an existing registration cannot be discarded by KEEP. Superseded queued requests coalesce against the newest acknowledged revision. An old device session cannot acknowledge a newly paired session's registration. Network response bodies have bounded size and elapsed read time, and update requests do not use an HTTP cache. The build includes an inventory of resolved release runtime dependencies for separate advisory checks.

Version 1.0.8 serializes pairing/clearing/registration acknowledgments under one process lock and reconciles an unacknowledged request on a cold start. An in-flight response cannot acknowledge a different pairing. Update ordering and manual completion use persisted counters instead of wall-clock comparisons; automatic checks also recover from a backward clock. Repeated identical WorkInfo snapshots no longer rebuild the screen. APK verification runs on a separate file executor, so an ongoing status/history request cannot silently consume an install click. A failed verification clears only its own ready-file metadata, never a newer download. Notification diagnostics distinguish actual FCM receipt from Android notification posting, permission/channel blocking and expiry; posting is not proof that the user saw a popup.

The upgrade compatibility matrix builds the pinned 1.0.9 source and current debug APKs with the same ephemeral CI debug identity. It seeds only synthetic local credentials, preferences and history, performs `adb install -r` without uninstalling, reboots, and verifies preservation including lock-screen consent on API 26 and 35. This checks Android data/Keystore upgrade behavior without copying the owner's credentials. Production signing continuity is checked separately by the release APK signer verification. Publishing requires both API upgrade jobs as well as unit/lint/build and the normal API 35 screen/reliability tests. Real Galaxy S23 Doze/FCM delivery and long-duration battery use still require a physical-device test; emulator success does not establish those guarantees.

Version 1.0.10 stores pending notification display separately from completed deduplication. A short SQLite ownership lease prevents simultaneous handlers from posting together; a killed handler can be recovered, and transient posting failures retry within the source expiry with a three-attempt limit. The OS notification uses the original ID and only-alert-once flag. There is no claim of atomic exactly-once delivery across the Android notification service and SQLite. Clearing local history does not clear recent delivery deduplication. Existing version-2 claims migrate as completed. The foreground receive path still renders prepared text without waiting for a server read, receipt request, exchange lookup or update check.

After FCM reports deleted messages, after first-unlock boot or after an app upgrade, bounded network-constrained work checks registration and reads only still-fresh assigned history. Six-hour maintenance requests can repair missing/expired FCM registration; they are a backup, not the primary delivery path or an exact schedule. Retries and redundant recovery requests are coalesced. A two-part timestamp/ID cursor prevents skipping notices sharing the same timestamp. Missing expiry metadata is never guessed, subscriptions remain enforced, and confirmed recovered chain groups expire even if Google already accepted a message. Recovery does not impersonate actual FCM receipt telemetry.

Connection status now shows network validation, Google Play Services, background restriction, battery saving/optimization, mobile-data saving, DND filtering, lock-screen permission and the last recovery check. Settings links open standard Android pages; the app never grants itself exemptions or bypasses security/DND. On the owner's S23, manually review the app's battery/background setting, Samsung's sleeping/deep-sleeping app list, background data, enabled notification channels and full-screen access. Samsung's private sleep lists cannot be verified from this app. No always-on service, wake-lock loop or rapid polling is added. A powered-off/offline/force-stopped device cannot be promised an on-time push. Reopen the app after an explicit force-stop; first unlock after reboot is required before credential-encrypted app data and boot recovery are available. Real device/network/Doze tests remain necessary.

After both the signed build and emulator tests pass, the existing Android workflow publishes the verified release to a private R2 prefix using short-lived GitHub OIDC. Only that main-branch Android workflow can publish. Unregistered and revoked devices cannot read either the release manifest or APK. The server prevents rollback and manifest races; in-app download links are never public. Increment `versionCode` and `versionName` for each functional app release. Keep the approved signing identity unchanged.

## Notification Display

There are separate Android notification channels for Upbit listings and chain halts. The app opens each channel's system settings so the owner can set sound, vibration and pop-up behavior independently of Telegram. Notification permission, network availability, Android Doze and Samsung settings can affect arrival and display. The app does not claim guaranteed delivery time or misuse call/alarm full-screen intents.

Version 1.0.4 adds an optional large alert overlay. It is off until explicitly enabled; the owner must grant this app Android's Draw over other apps permission. The overlay occupies about 82% of the unlocked screen, scrolls without truncating the original notice, and emphasizes the named KRW asset, market capitalization and overseas spot exchanges. Up to ten recent arrivals can be revisited within the popup. Close controls stay outside the scroll area. The foreground service exists only while the popup is displayed, has an explicit dismiss notification, stops after three minutes, and never restarts itself. Screen-off and task removal close it. It cannot cover the lock screen or wake a sleeping device. If Android denies a background service launch, the ordinary notification remains available.

Version 1.0.9 adds a separate, opt-in locked/screen-off alert activity using Android's notification full-screen intent API. Existing installations keep it off until the owner explicitly accepts that coin details and notice text will be visible without unlocking. Turning off `잠금 화면에 내용 표시` also suppresses full-screen details. On Android 14+, the owner must also grant this private app Full-screen notifications special access; the app never grants it for itself. Settings show the missing permission and offer the system settings page. Enable `잠금·화면 꺼짐에도 큰 알림` in app Settings after updating, accept the disclosure, then allow the system permission. The preview button only previews local synthetic content and does not prove screen-off FCM delivery.

For a fresh notification while locked or noninteractive, the app attaches an immutable full-screen PendingIntent only when the setting, notification permission, enabled subscription and high-importance channel permit it. The non-exported activity looks up the saved row, rejects unknown/expired entries, and uses show-when-locked/turn-screen-on without dismissing the keyguard. It displays only the alert, never pairing/settings or device credentials. Opening the main app requires the ordinary unlock challenge initiated by an explicit button press. The window closes after at most one minute or on screen-off; rotation and duplicate intents do not prolong it. Unlocked-screen overlays keep their existing behavior. Disabled/denied full-screen access leaves the normal notification path intact. No permanent service, polling, extra exact alarms or wake locks are added. Android and Samsung still control whether the full-screen notification may launch; DND, channel settings and OEM behavior are not bypassed.

The system still controls its own heads-up notification size. Expanded system notifications highlight the important fields and offer an explicit large-view action. Tapping any alert opens a full-height, scrollable in-app view. There is no call/alarm impersonation, accessibility-service workaround or automatic permission grant. The private sideloaded app does not claim automatic eligibility for Play Store full-screen intent permission.

## Build And Test

Use JDK 17, Gradle 8.13 and Android SDK platform 36. Run from this directory:

```sh
gradle :app:testDebugUnitTest :app:lintDebug :app:assembleRelease
gradle :app:connectedDebugAndroidTest
```

The `Android Alert App` workflow builds the app and checks its views in an Android 15 emulator. A release without an approved signing identity is explicitly an **unsigned verification artifact**, not an installable release. Signing credentials must be approved by the owner and supplied only via the repository's encrypted `COIN_ALERTS_KEYSTORE_B64` and `COIN_ALERTS_KEYSTORE_PASSWORD` secrets. Do not change the signing identity between updates.

Server tests use synthetic Firebase credentials and mocked Google responses:

```sh
node --test server-auth/native-alerts.test.mjs server-auth/chain-alerts.test.mjs server-auth/board-permissions.test.mjs
```
