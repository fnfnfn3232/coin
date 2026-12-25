# App Review: 1.0.7

Scope: Android app source, manifest, update publication boundary and resolved runtime dependency inventory. This is a code review and regression check, not a guarantee of absence of vulnerabilities or a penetration test of the owner's phone.

## Fixes

- Serialized registration requests no longer discard a preference or token change arriving during an active request. Acknowledged revisions coalesce queued requests without hiding a newer change. Session checks prevent a previous device pairing from acknowledging a new pairing.
- Unauthorized registration and update downloads stop retrying as ordinary network failures.
- JSON response bodies have an elapsed read limit as well as a size limit. Requests avoid HTTP caching; redirects remain disabled. Interrupted downloads remove partial files.
- Update completion, actual installation and failure remain distinct. Explicit installation prompts only follow user-requested checks or notification opens, and the inline button stays next to the check control.
- Destroyed activities no longer rebuild their detached views during background callbacks.

## Boundaries Retained

- Device credentials use Android Keystore-backed authenticated encryption; Firebase service-account private keys are not embedded in the app.
- Cleartext traffic and app data backup are disabled. Push/overlay services and the update FileProvider are not exported. Its sharing scope remains the private update cache only.
- Update installation still verifies the real APK's digest, size, package, increasing version and exact installed signer. UI metadata alone cannot authorize installation.
- Alerts do not gain call/alarm full-screen intents, accessibility services, lock-screen overlays or automatic permission grants. Overlay display is opt-in, time-limited and stops on screen-off.
- Telegram, app subscriptions, KRW listing filtering and chain-value thresholds are unchanged.

## Checks

- Unit tests distinguish real/test titles and all update result states.
- Emulator tests cover real/test styling, text contrast in both themes, update prompts and inline controls, false APK metadata rejection, credential storage, registration revisions, non-exported services, backup/cleartext settings, overlays and existing history migration.
- Server regression tests cover native authentication, private release access, signer pinning, rollback/race protection and push isolation.
- The signed build emits `release-runtime.json`. Advisory checks of this inventory are point-in-time checks; absence of a published match is not proof that a dependency is vulnerability-free.
