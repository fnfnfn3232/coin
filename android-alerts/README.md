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

## Notification Display

There are separate Android notification channels for Upbit listings and chain halts. The app opens each channel's system settings so the owner can set sound, vibration and pop-up behavior independently of Telegram. Notification permission, network availability, Android Doze and Samsung settings can affect arrival and display. The app does not claim guaranteed delivery time, bypass Do Not Disturb, request overlay permission, or misuse call/alarm full-screen intents.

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
