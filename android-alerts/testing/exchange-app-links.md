# Exchange App Link Contracts

Verified 2026-12-28. These links only navigate to a market. They contain no
order side, quantity, price, account credential, or transaction action.

## Binance

The vendor's public header configuration at
https://bin.bnbstatic.com/static/configs/header/common/config.json maps spot
navigation to `bnc://app.binance.com/trade/trade?at=spot` and shows lowercase,
concatenated symbols (for example `symbol=bnbbusd`). Generate the USDT pair
as `symbol=diausdt`, not a website path such as `/en/trade/DIA_USDT`.
The target package remains `com.binance.dev`.

## Gate

The official app download page https://www.gate.com/appdownload linked version
8.50.0, package `com.gateio.gateio`. Its public AndroidManifest VIEW filters
register HTTPS authorities `gate.com` and `gate.io`, not `www.gate.com` or
`www.gate.io`. The official spot-market path is `/trade/BTC_USDT`.
The old generated www hosts therefore do not match these Android filters.
Use the registered bare authorities, with an explicit Gate package binding.

## Verification Boundary

Instrumentation tests assert exact URI parameters, app-only package binding,
spot-only listing eligibility, and native IntentFilter host matching. They do
not claim that a vendor app reached its trading screen: Android accepting
startActivity is only a handoff acknowledgement. Verify the final market
screen on a device with the vendor apps installed. The local BTC/USDT commands
in Settings support that check without sending an announcement or placing an
order. There is no browser, store, chooser, launcher-only, or web fallback.
