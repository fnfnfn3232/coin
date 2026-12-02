# Spot Market Futures Marks

`futures_listings.py` collects catalog metadata during the existing protected
snapshot rebuild. Browsers receive a small `futuresListings` section alongside
market rows; rendering a badge does not fetch an exchange API or load futures
price rows. The six small local logo files are shared across every row.

Sources:

- Binance USDT-quoted and USDT-margined USD-M exchangeInfo: https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Exchange-Information
- Bybit USDT-quoted and USDT-settled linear instruments, including all cursor pages: https://bybit-exchange.github.io/docs/v5/market/instrument
- OKX SWAP and FUTURES instruments: https://www.okx.com/docs-v5/en/#public-data-rest-api-get-instruments
- Coinbase / Deribit public future instruments, consistent with this site's existing Coinbase futures view: https://drb.coinbase.com/api/v2/public/get_instruments?currency=any&kind=future&expired=false
- Bitget USDT futures only: https://www.bitget.com/docs/catalog/classic-contract-market/classic-contract-market
- Gate USDT perpetual contracts only: https://www.gate.com/docs/developers/apiv4/en/futures/

Catalog version 2 restricts Coinbase / Deribit to linear USDC-quoted and
USDC-settled futures. All other exchanges require USDT. Old mixed-quote catalogs
cannot be reused, including on collection failure or from a browser startup cache.
The quote restriction applies equally to CoinMarketCap and CoinGecko fallbacks.

Each logo links to the actual native contract in a new tab, with `noopener
noreferrer`. Multiplier prefixes are retained in URLs, and perpetual contracts
take priority over dated contracts when both exist. Coinbase uses the official
Deribit trading interface for this site's Coinbase / Deribit catalog. Browser
rendering only permits the six known trading domains and expected quote routes.

Only active crypto contracts count. Options, pre-market, upcoming, suspended,
delisted and explicit non-crypto products do not count. Dated contracts also
count on the sources that return them; one exchange still produces one mark.
Gate's badge currently covers its perpetual contract catalogs.

If Binance or Bybit rejects the build server's region, CoinMarketCap's corresponding
perpetual markets are a fallback, including every result page and official project
names. Rows must identify the requested exchange and its trading URL, and have a
market observation within 15 minutes. CoinGecko derivatives remain a second
fallback with coin IDs and unexpired contracts. Observation clocks are retained.

Catalogs refresh at most once per ten minutes. An upstream failure retains the
last verified same-quote catalog without an age cutoff or advancing its observation
clock. Retained logos and contract links remain visible. Hover text identifies a
retained listing and its actual verification timestamp. A successful, complete
catalog refresh replaces the evidence and removes delisted contracts; a failed
refresh is never treated as a delisting. Unidentified listings show no badge.

Exchange-specific spot identities take precedence over cross-exchange names.
Ambiguous ticker-only matches are omitted. Coinbase underlying UUIDs are resolved
against its official crypto asset metadata. Known multiplier symbols are mapped
only when that underlying exists. Brand/ticker aliases preserve native spot IDs.
Conflicting verified CoinGecko IDs are not merged, even when names are identical.
Raw contract lists and upstream error details stay out of browser responses.

Matching policy version 2 accepts real project names equal to their ticker (Sui,
Aave, BNB), rather than treating them as missing identity. Verified branding
variants are shared from `comparison-identity.js` through the generated
`futures-listing-aliases.json`; run
`node .github/scripts/futures-listing-aliases.cjs --write` after editing aliases.
All equivalent reference names are retained for rendering on different boards.
When Coinbase's separate spot metadata omits an active futures underlying, an
unambiguous cross-board identity can supply its name. Conflicting names or
verified IDs still prevent a match. Native contract keys remain usable when a
spot row has a different comparison ticker, subject to the same identity checks.

Policy version 3 also covers the production CMC path: mixed-case symbols, provider
branding and NEIRO's native multiplier contract. Names such as edgeX/Definitive,
Velo/Velodrome and legacy ethDYDX are not assumed interchangeable. Unresolved
names stay server-side and appear in audit review, never as a claim of listing.

Listing-only naming evidence includes:
- https://www.binance.com/en/research/projects/arpa
- https://www.binance.com/en/research/analysis/home
- https://www.binance.com/en/how-to-buy/magic-token
- https://docs.neo.org/docs/faq/basic.html
- https://www.coinbase.com/legal/digital-asset-disclosures
- https://www.coinbase.com/en-ca/converter/ldo/jasmy
- https://www.bitget.com/support/articles/12560603828482
- https://www.heyelsa.ai/
- https://wayfinder.ai/prompt

Every rebuild audits all spot rows against the raw active contract catalogs and
the actual browser rendering functions before publishing. It reports unresolved
ticker collisions separately and fails on a missing badge for an unambiguous
underlying. Tests deliberately reproduce omissions, unsafe URLs, comparison
aliases, and unrelated projects sharing a ticker. The audit runs only on the
build server; it adds no browser requests or per-coin API calls.

The rebuild watchdog checks after both successful and failed trusted comparison
monitor runs. Live price checks cannot hide a stopped snapshot rebuild. Separate
`futures_listings` monitoring verifies all six catalogs, quotes, nonempty links
and assets, errors, and observation age (30 minutes), without extra exchange
requests. Catalog freshness is also included in the build audit, even when no
raw contracts are present. Stale catalogs stay visible and clickable with their
last-verification timestamp; monitoring still marks them delayed and retries.
If no usable evidence has ever been received, the UI shows a delayed-check state
rather than a misleading no-listing dash. Current catalogs with no matching
contract retain the dash. Diagnostic details remain in the password-protected
admin history. Recovery checks the last completed rebuild even when live-price
monitoring succeeds, respects the active-run lock and retry cooldown, and does
not require an operator to notice an empty badge column.
