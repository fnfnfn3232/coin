# Server-side login option

## Listing Alert Priority And ICNT Identity

Listing messages use the prepared in-memory exchange index and preformatted KRW caps.
They do not wait for a snapshot read, a new overseas listing request or a cap refresh.
Missing optional data stays unknown without postponing the verified announcement.
Native delivery is scheduled after durable enqueue, before awaiting Telegram transport.
Regression tests cover blocked optional reads, absent catalogs and a stalled Telegram response.

Upbit's public [market list](https://api.upbit.com/v1/market/all) names ICNT
`Impossible Cloud Network`; Gate's official
[ICNT spot pair](https://api.gateio.ws/api/v4/spot/currency_pairs/ICNT_USDT) and
[currency metadata](https://api.gateio.ws/api/v4/spot/currencies/ICNT) use
`Impossible Cloud Network Token`. The reviewed ICNT-only alias accepts these two
names without weakening symbol, contract-address or verified-identifier conflict
checks. It applies to existing prepared records as well as refreshed ones. The
hourly listing and five-minute cap preparation cadences are unchanged; no app
update or real test notification is needed for this server-side correction.

The existing scheduled comparison monitor also reviews rejected same-symbol names
per exchange, even when another exchange already matches. It records bounded
review candidates in private administrator refresh history. Unreviewed terminal
`Token`/`Tokens` spelling differences mark the existing notice-catalog health
check as needing attention and emit a workflow warning; the existing sustained
incident policy remains in place. This is a review signal, not automatic identity
approval, and never pauses listing delivery or adds requests to its fast path.

## Manual Upbit Audit Quantities

`/api/audit-adjustments?reportId=upbit_asset_report_YYYYMM` reads manual quantities for a report with the existing active site session. `PUT /api/audit-adjustments` additionally requires the existing administrator authorization. Corrections are shared on the site's audit table, not private per-browser edits. Each report/symbol record contains optional `ledgerQuantity` (A), `blockchainQuantity` (B), a revision and a server timestamp. Null restores the original field. The original market snapshot and PDF rows are never rewritten. Only unambiguous symbols present in that report can be changed. Nonnegative decimal strings support 30 whole digits and 18 fractional digits; negative values, scientific notation, invalid commas and numeric JSON coercions are rejected.

Storage transactions enforce per-record optimistic concurrency. Reset retains a revision tombstone to prevent a stale editor from restoring an older correction. Identical retries return the current record without another revision. The UI keeps confirmed corrections on read failure, blocks editing without a confirmed read, preserves draft input on save failure and prevents an older GET from replacing a successful PUT. It caches reads for one minute while viewing the table, with no new timer or blockchain/exchange polling. Logout clears the protected in-memory cache and closes the editor.

Edited quantities and rows show `수정됨`, with original quantities available in the editor and tooltips. A-only edits change A's comparison delta and B/A, not independent B. B edits also change B's delta, supply share and B-times-price valuation. Comparisons remain against the previous official report. BigInt-scaled decimal arithmetic preserves exact quantities and deltas; KRW valuations continue using the existing reference-price calculation. The row's current sorting/filtering is reapplied after save. Opening the edit dialog blocks the existing application auto-reload guard; the helper script has a new cache version.

The latest active report's corrected B is also used for both Telegram and native chain-alert valuations. A-only corrections do not substitute for B; restoring B uses the original report quantity again. Notifications label manual quantities `수정됨` with the server edit timestamp. Corrections on an older comparison report never override the current report. The strict notification limits are Upbit below KRW 2,200,000,000 (22 eok) and Bithumb below KRW 1,500,000,000 (15 eok); equality is excluded. Block detection targets and confirmation durations are unchanged. The pencil glyph is from Lucide; its license is included at `android-alerts/app/src/main/assets/licenses/lucide.txt`.

A current-report B change atomically advances the valuation revision without changing bot/device credentials or subscription settings. Policy version 8 retires obsolete pending block pages and native recovery eligibility, preserves sent-incident deduplication and leaves Upbit listing notices independent. Previously excluded incidents can be re-evaluated; undelivered incidents whose old pages were retired require fresh confirmations. Telegram and FCM recheck the revision before transmission. Native fresh-history recovery also pauses until the policy is applied. Already accepted network requests or already delivered messages cannot be recalled. A transient valuation read failure stays fail-closed and retries the incident on a later existing monitor cycle rather than permanently treating the failed lookup as an exclusion. There is no new blockchain/exchange poll or app/APK update.

GitHub Pages is static hosting. A password written in `index.html` only hides the screen; it does not protect `data.js` or API responses. Real login validation needs a server API that checks the password before returning protected data.

This folder contains a Cloudflare Worker template for that server API.

The current frontend is wired to use this API when `window.SERVER_AUTH_API_BASE` is set before the main script runs. Until a Worker URL is configured, the existing client-side lock remains as a fallback so the live site does not break.

## What changes

- Password is not stored in `index.html`.
- Browser sends password to `/api/login`.
- Worker validates it against a secret hash stored in Cloudflare environment variables.
- Worker sets an `HttpOnly` session cookie.
- Protected APIs, such as `/api/news`, return data only when that cookie is valid.
- Coinness news is stored and returned as preview-only data. Full original text is intentionally not stored.
- `/api/l2-fees` requires an active site session and returns the latest DefiLlama chain-fee aggregates for a reviewed set of major Ethereum L2s, including chains without a listed token. App fees and L1s are excluded. The shared Durable Object cache lasts 10 minutes, merges concurrent refreshes, and preserves the last successful result on upstream errors with a 1-minute retry cooldown. Missing metrics are `null`, never fabricated as zero. `fetchedAt` is the retrieval time, not the end of the provider's aggregation period. L2 coverage is defined in `L2_FEE_CHAINS` and should be reviewed when new chains are added.
- Board attachments can be stored in the private Cloudflare R2 bucket bound as `BOARD_MEDIA_BUCKET`.
- New members enter an email address and choose their own password, then wait for approval in the site admin panel.
- Member passwords must be 8-20 characters, include both an English letter and a number, and cannot repeat the same character more than four times in a row.
- Member passwords are stored only as salted `PBKDF2-SHA256` hashes using 100,000 iterations. Plaintext passwords are never emailed to the administrator or saved in member records. Existing 210,000-iteration hashes remain valid. The current count is chosen to keep signup and login within the Cloudflare Workers Free CPU allowance.
- Approved members log in with their email address and chosen password. When a verified sender is configured, a forgotten password can be reset with a one-time code sent to that member's own email address.
- Membership approval grants main-site access, board reading, and attachment downloads to every approved member. `board-write-approve` separately allows posts, comments, uploads, and managing content. Revoking writing preserves read access; revoking board access removes both. Existing memberships migrate once to read-only under `boardPermissionVersion: 2`; old combined board approvals no longer grant writing. New writing approvals and explicit revocations are preserved after migration. Pending, rejected, and blocked members still cannot log in.
- Members with writing approval may create 3 posts per calendar day in Asia/Seoul. Deleting a post does not refund its quota; comments and edits do not count, and administrators are exempt. The Worker commits the post and per-member daily counter in one storage transaction. Counters are included in daily backups.
- Run `node --test server-auth/board-permissions.test.mjs server-auth/security-regression.test.mjs` from the repository root to check permissions and post limits.

## Required Cloudflare Worker environment variables

- `FRONTEND_ORIGIN`
  - Example: `https://fnfnfn3232.github.io`
- `SITE_PASSWORD_SHA256`
  - SHA-256 hex of the site password.
- `SESSION_SECRET`
  - Long random string used to sign session cookies.
- `RESEND_API_KEY`
  - Optional Resend API key used only by the Worker to send login codes.
- `RESEND_API_KEY_2`
  - Optional key from a second Resend account. Use this when `OTP_EMAIL_TO_2` differs from the first Resend account email and no verified sender domain is configured.
- `OTP_EMAIL_TO`
  - First private destination address for login codes. Keep it as a Worker/GitHub secret.
- `OTP_EMAIL_TO_2`
  - Optional second private destination address. Only these registered addresses can request a code.
- `OTP_EMAIL_FROM`
  - Optional verified sender for member password-reset and status emails, for example `ComaCap <login@your-domain.example>`.
  - Member signup and administrator approval work without this setting.
- `MEMBER_REGISTRATION_ENABLED`
  - Optional. Set to `false` to hide and disable new signup requests without deleting existing members.
- `NEWS_LIMIT`
  - Optional. Coinness currently accepts up to 40 per fetch; keep this at `40`.
- `NEWS_STORE_LIMIT`
  - Optional. The Worker keeps up to 1000 merged Coinness items for paging and search.
- `NEWS_CACHE_SECONDS`
  - Optional. Default/recommended value is `600` seconds, so Coinness is fetched at most about once every 10 minutes per active Worker isolate.
- `BOARD_MEDIA_BUCKET`
  - R2 bucket binding used for board attachments.
  - Recommended bucket name: `coin-board-media`.
  - Keep the bucket private. Downloads should continue through `/api/board/media/...`, where the Worker checks both login and board approval first.

## Generate password hash

In PowerShell:

```powershell
$password = "your-password-here"
$bytes = [Text.Encoding]::UTF8.GetBytes($password)
$hash = [Security.Cryptography.SHA256]::Create().ComputeHash($bytes)
($hash | ForEach-Object { $_.ToString("x2") }) -join ""
```

## API shape

Login:

```http
POST /api/login
Content-Type: application/json

{"password":"..."}
```

Member password login:

```http
POST /api/login/member/password
Content-Type: application/json

{"email":"member@example.com","password":"the member password"}
```

Member signup stores a pending approval request with the email address and password chosen on the site:

```http
POST /api/signup/request
Content-Type: application/json

{"email":"member@example.com","password":"the member password"}
```

The submitted email address is not verified. Review the applicant in the site admin screen and approve only people you recognize. Passwords are stored only as salted PBKDF2 hashes.

If a verified sender is configured, forgotten passwords can be reset with a 10-minute code delivered to the approved member's own email:

```http
POST /api/member/password/reset/request
POST /api/member/password/reset/confirm
```

News:

```http
GET /api/news?limit=40&offset=0&q=검색어
Cookie: coin_board_session=...
```

Coin introduction issues:

```http
GET /api/coin-issues?asset=SKY:skyprotocol&page=1
GET /api/coin-issues/coinness-123456?asset=SKY:skyprotocol
```

- The `*/10 * * * *` server cron refreshes the shared Coinness preview feed and indexes related articles, even with no visitors. There is no additional API key or desktop task.
- Matching uses official Coinness `originCodes`/`quickOrderCode` and unique names from the trusted market snapshot. Ambiguous tickers are not guessed; longest project names take precedence over substrings.
- Telegram recognizes explicit `$ticker`/`#ticker` markers without requiring another financial keyword, Korean particles after unique tickers, and spaced Korean project names. Generic bare words and genuinely different named projects sharing a ticker still fail closed. A ticker-only exchange metadata fallback does not create an invented second project in the news catalog.
- Each coin retains up to 500 automatic news entries and 100 Telegram issues independently; manual issues have no count quota. Authorized Telegram channels retain full text separately from list previews. Administrator-deleted automatic IDs remain suppressed on reimport.
- Content matching shares the reviewed project alias registry with the browser. Equivalent exchange names resolve to one project identity, while automatic entries remain available under existing board keys so older manual posts and deletion histories stay addressable. Verified identifier/contract conflicts and genuinely different named projects remain separate.
- Unique uppercase tickers also match short updates without another finance keyword, including digit-leading tickers. URLs, user handles, parenthesized quote-market lists, common financial prose (such as Korean risk/stable terms), and ambiguous industry hashtags are not treated as project evidence. Reviewed Korean project nicknames are explicit aliases, not fuzzy substring guesses.
- Matching upgrades replay the recent 48-hour channel window with the existing two-page checkpoint budget and continue once per minute. Saved full-text Telegram entries are rechecked in indexed batches of 40, with a durable repair cursor, single-flight execution, and unchanged 100-entry retention. Unavailable bodies are counted and preserved instead of being deleted on the basis of excerpts. Manual entries and Coinness news are not rematched by this repair.
- The authenticated deployment-only Telegram probe reports version 9, the entire public identity catalog, recent public post IDs/titles and association checks, plus archive repair progress. It distinguishes missing links from deliberate administrator suppression and retention. It does not expose manual content or create an anonymous diagnostic route.
- Reviewed branding sources: [Avantis to Veranta](https://developer.avantisfi.com/blog/introducing-veranta), [APENFT to AINFT](https://feed.bithumb.com/notice/1651300), [Stratis to Xertra](https://m-feed.bithumb.com/notice/1651070), and [TON to GRAM](https://announcements.bybit.com/en/article/bybit-toncoin-ton-gram-gram--blt617f4bf48950ab77/). Named Superform UP/UP2 and MetaDAO META/META2 content identities share automatic entries without moving their native board keys.
- Coinbase's [Robo Token currency metadata](https://api.exchange.coinbase.com/currencies/ROBO) and Binance's [Fabric Protocol listing](https://www.binance.com/en/support/announcement/detail/20ac487755434d559568552e9812cbf0) share the Ethereum contract `0x32b4d049fe4c888d2b92eecaf729f44df6b1f36e`; these content names are aliases, not a ticker-only inference.
- Read access requires an active site session. All manual changes and automatic-news deletion require an administrator session and a fresh administrator password. Automatic source text cannot be edited; deleted news IDs stay suppressed on reimport.
- Issue archives, deletion markers and import checkpoints are included in the encrypted database backup. Failed imports do not advance the checkpoint and are retried; existing entries remain readable.
- An open issue list checks stored updates once a minute. Reading an article, writing a draft, hidden tabs and closed dialogs do not poll or discard edits.
- Only the visible page (10 entries) may include short bodies: at most 8 KiB per serialized post and 24 KiB total. These texts open immediately from session memory without another detail request; metadata stays separate. Large manual bodies are fetched on hover/focus or click, with overlapping requests coalesced, never fetched for every coin.
- Body caches expire after one minute, are invalidated by revisions and mutations, and are cleared on logout. Reading cached entries does not extend their original freshness timestamp. Direct article reads do not run the news importer; initialized list requests reindex in the background.

Logout:

```http
POST /api/logout
```

## Important limitation

This protects data served by the Worker. Generated `data.js`, `board_snapshot.json`, audit data, and news lists must stay untracked and be published only to the authenticated Worker store. Files committed to the GitHub repository or GitHub Pages are public and bypass Worker login.

Also, do not reuse the old client-side password as the Worker password after deployment. The old password has already existed in public frontend code. Use a new password when setting `SITE_PASSWORD_SHA256`.

## Frontend hookup

After the Worker is deployed, add this before the main inline script in `index.html`:

```html
<script>
  window.SERVER_AUTH_API_BASE = "https://coin-board-auth.your-subdomain.workers.dev";
</script>
```

Then remove the legacy client-side fallback password from `index.html` once the Worker login is confirmed.

## Deploy with GitHub Actions

This repo includes `.github/workflows/deploy-worker.yml`.

Add these GitHub repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `SITE_PASSWORD_SHA256`
- `SESSION_SECRET`
- `RESEND_API_KEY` (optional, required for email code login)
- `RESEND_API_KEY_2` (optional key for the second destination when using the default Resend test sender)
- `OTP_EMAIL_TO` (optional, required for email code login)
- `OTP_EMAIL_TO_2` (optional second permitted email address)
- `OTP_EMAIL_FROM` (optional; use a Resend-verified sender domain for member password-reset and status emails)

The deploy workflow creates and uses two private R2 buckets:

- `coin-board-media`: live board attachments
- `coin-site-backups`: encrypted database snapshots and attachment backup copies

No public R2 URL or download route is enabled for `coin-site-backups`. The Cloudflare API token needs permission to deploy Workers and manage/read/write R2 buckets.

## Member and attachment security

- Active members can read/download. Posting requires a separate administrator grant and remains limited to three new posts per Korea calendar day.
- Only the owning member or an authenticated administrator can modify/delete a post or comment. Legacy post passwords no longer bypass member ownership. Records without a member owner are administrator-managed.
- Upload sessions are bound to the initiating account. Chunk writes and completion are serialized per upload; temporary Durable Object chunks are removed after completion. In-progress legacy member uploads without ownership metadata must be restarted after deployment.
- JSON/form/password API bodies are capped at 256 KiB while streaming. Binary requests are capped at 8 MiB. The normal chunked uploader still supports files up to 200 MiB. This is not an aggregate storage quota.
- All administrator password checks share the login failure limit, including concurrent requests. The public Worker overwrites the internal client-IP forwarding header.
- A login expires at its original 24-hour deadline; page reloads and session checks preserve that deadline instead of silently extending it. The explicit session-extension endpoint starts a new 24-hour window and is limited to three uses per session in server storage. Retrying the same extension request is idempotent. Explicit logout revokes the full session identity, including extended token copies, and removes its extension record. Existing cookies and member approvals do not require a migration.
- An explicit bearer token cannot inherit a different account's cookie privileges. Authentication fails closed when the authentication storage binding is absent.
- Board mutations are serialized because posts/comments/views share a single storage record.

Run `node --test server-auth/board-permissions.test.mjs server-auth/security-regression.test.mjs` for permission, concurrency, session, upload, request-size and existing HTML/download-header regressions. These are isolated tests, not a third-party penetration test.

Attachments are served through the authenticated Worker with restrictive content types and response headers. No antivirus engine scans attachment contents: downloaded archives, executables, documents or HTML may still be unsafe when opened locally. Never publish private member or board data into the public GitHub repository; static GitHub files are not protected by the Worker login.

## Automatic R2 backups

The Worker runs a scheduled backup every day at 03:17 KST (18:17 UTC).

- Database data is read one section/record at a time and encrypted in 64 KiB AES-256-GCM frames before it is written to `database/YYYY-MM-DD.cbk`. R2 multipart uploads use one reusable 5 MiB buffer, rather than retaining the whole archive and multiple full-size encryption copies. Individual stored values and the normal market cache still require memory; this is not an absolute bound on total isolate memory.
- New backups use the `CBK2` envelope. Every frame authenticates a random per-file identifier, its sequence number and its data/end-marker flag. Truncated, reordered, modified or cross-file frames fail verification. The decrypted JSON schema is unchanged. Existing `CBK1` backups are not rewritten or deleted.
- The daily object is published only after all upload parts succeed. Failed multipart uploads are aborted and may be retried; concurrent backup calls within the Durable Object share one operation. As before, independently read sections may reflect writes made during the backup interval; this is not a transactionally frozen database snapshot.
- Issue and counter scans are uncached and bounded to one record per read. Media metadata scans skip chunk-key ranges without reading file bodies. Legacy attachment chunks are copied sequentially; R2 attachment copies stream their source body directly to the private backup bucket.
- Daily database snapshots are kept for at least 30 days, with a one-day pruning safety margin after the lock expires.
- R2 attachment chunks are copied incrementally to the `media/` prefix. A scheduled run copies up to 50 missing chunks so normal Worker traffic is not crowded out.
- Legacy attachments that still live in the Durable Object are copied to `legacy-media/`.
- Deleting a live attachment does not automatically delete its backup copy.
- The latest successful run summary is stored privately as `status/latest.json`.
- R2 bucket lock rules protect `database/`, `media/`, and `legacy-media/` objects from deletion or overwrite for 30 days. `status/latest.json` stays unlocked so the daily status can be updated.
- The deploy workflow preserves unrelated bucket lock rules and fails deployment if these three protection rules cannot be applied and verified.

The encryption key is derived from `BACKUP_ENCRYPTION_KEY` when that optional Worker secret exists. Otherwise the existing `SESSION_SECRET` is used, so no extra setup is required. Keep the secret used for encryption: changing or losing it makes older encrypted snapshots impossible to restore.

### Verify or restore a downloaded backup locally

Use Node.js 22 or newer. Supply the original encryption secret through the local `BACKUP_RESTORE_SECRET` environment variable, never as a command-line argument, public repository file, or chat message:

```text
node server-auth/restore-backup.mjs INPUT.cbk OUTPUT.json
```

The utility supports both CBK1 and CBK2, never overwrites an existing output, and removes partial output if authentication fails. It decrypts to a local JSON file only; it does not change the live database. The output contains private member/content data and must remain outside the public repository. The input file and secret are both required. CBK1 restoration buffers the old ciphertext as required by its original single-message format; CBK2 restoration decrypts frame by frame. Rebuildable SQL content indexes are still excluded from canonical backups, as before.

Run `node --test server-auth/backup-regression.test.mjs` for large-archive multipart round trips, old-format compatibility, tamper/truncation rejection, failure recovery, deduplication and streaming attachment regressions. The private `status/latest.json` and `scheduled_backup_complete` log include encrypted byte count, envelope version and upload-part count for correlation with future metrics; no secrets or content are logged.

Korean GitHub menu path:

1. Repository page
2. `Settings`
3. `Secrets and variables`
4. `Actions`
5. `New repository secret`

After all four secrets are added:

1. Go to `Actions`
2. Select `Deploy Cloudflare Worker`
3. Select `Run workflow`

The Worker name is `coin-board-auth`. After a successful deploy, Cloudflare will show a URL similar to:

```text
https://coin-board-auth.<your-subdomain>.workers.dev
```

Use that URL as `window.SERVER_AUTH_API_BASE`.

Last deployment trigger prepared at 2026-06-12 17:16:37 +09:00.
