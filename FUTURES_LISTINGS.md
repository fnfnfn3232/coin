# Spot Market Futures Marks

`futures_listings.py` collects catalog metadata during the existing protected
snapshot rebuild. Browsers receive a small `futuresListings` section alongside
market rows; rendering a badge does not fetch an exchange API or load futures
price rows. The six small local logo files are shared across every row.

Sources:

- Binance USD-M and COIN-M exchangeInfo: https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Exchange-Information
- Bybit linear and inverse instruments, including all cursor pages: https://bybit-exchange.github.io/docs/v5/market/instrument
- OKX SWAP and FUTURES instruments: https://www.okx.com/docs-v5/en/#public-data-rest-api-get-instruments
- Coinbase / Deribit public future instruments, consistent with this site's existing Coinbase futures view: https://drb.coinbase.com/api/v2/public/get_instruments?currency=any&kind=future&expired=false
- Bitget USDT, USDC and coin-margined contracts: https://www.bitget.com/docs/catalog/classic-contract-market/classic-contract-market
- Gate USDT and BTC perpetual contracts: https://www.gate.com/docs/developers/apiv4/en/futures/

Only active crypto contracts count. Options, pre-market, upcoming, suspended,
delisted and explicit non-crypto products do not count. Dated contracts also
count on the sources that return them; one exchange still produces one mark.
Gate's badge currently covers its perpetual contract catalogs.

If Binance or Bybit rejects the build server's region, CoinGecko's corresponding
derivatives exchange catalog is a fallback. Only crypto tickers with a matching
exchange trade URL, verified coin ID, no expired contract and a trade observation
within 15 minutes are used. The original observation clock is retained.

The OIDC-authenticated build can also load these two official catalogs through
the existing protected Worker probe. Worker requests are coalesced and cached for
ten minutes, store only normalized base symbols, and never proxy arbitrary URLs.
Only observations within 30 minutes are accepted by the build. This avoids both
build-server region blocks and shared provider throttling, without browser calls.

Catalogs refresh at most once per ten minutes. An upstream failure retains the
last verified catalog for at most six hours without advancing its observation
clock. Hover text identifies a retained listing. Expired or unidentified listings
show no badge, rather than asserting that the asset is not listed.

Exchange-specific spot identities take precedence over cross-exchange names.
Ambiguous ticker-only matches are omitted. Coinbase underlying UUIDs are resolved
against its official crypto asset metadata. Known multiplier symbols are mapped
only when that underlying exists. Brand/ticker aliases preserve native spot IDs.
Conflicting verified CoinGecko IDs are not merged, even when names are identical.
Raw contract lists and upstream error details stay out of browser responses.
