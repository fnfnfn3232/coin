"""Compact, server-refreshed futures listing evidence for spot market rows."""

import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode

from robinhood_market import name_key, same_name

EXCHANGES = ("binance", "bybit", "okx", "coinbase", "bitget", "gateio")
MAX_AGE = 6 * 3600
SYMBOL = re.compile(r"[A-Z0-9]{1,40}")
COINBASE_URL = "https://drb.coinbase.com/api/v2/public/get_instruments?currency=any&kind=future&expired=false"


def canonical(symbol, name=""):
    if name_key(name) == "gensyn" and symbol in {"AI", "AIGENSYN"}:
        return "AIGENSYN"
    if name_key(name) == "superform" and symbol in {"UP", "UP2", "SUPERFORM"}:
        return "UP"
    if name_key(name) == "metadao" and symbol == "META2":
        return "META"
    if symbol == "BEAMX" and name_key(name) == "beam":
        return "BEAM"
    return symbol


def underlying(raw, known):
    if raw in known:
        return raw
    for prefix in ("1000000", "10000", "1000"):
        if raw.startswith(prefix) and raw[len(prefix):] in known:
            return raw[len(prefix):]
    return raw


def active_contracts(exchange, payload, now):
    if exchange == "binance":
        rows = payload.get("symbols") if isinstance(payload, dict) else None
    elif exchange == "bybit":
        rows = (payload.get("result") or {}).get("list") if payload.get("retCode") == 0 else None
    elif exchange in {"okx", "bitget"}:
        rows = payload.get("data") if payload.get("code") == ("0" if exchange == "okx" else "00000") else None
    elif exchange == "coinbase":
        rows = payload.get("result") if not payload.get("error") else None
    else:
        rows = payload
    if not isinstance(rows, list):
        raise ValueError("invalid_futures_catalog")
    result = set()
    for row in rows:
        if not isinstance(row, dict):
            continue
        if exchange == "binance":
            valid = row.get("status", row.get("contractStatus")) == "TRADING" and row.get("contractType") in {
                "PERPETUAL", "CURRENT_QUARTER", "NEXT_QUARTER"}
            valid = valid and row.get("underlyingType", "COIN") == "COIN"
            base, launch = row.get("baseAsset", ""), row.get("onboardDate")
        elif exchange == "bybit":
            valid = row.get("status") == "Trading" and row.get("contractType") in {
                "LinearPerpetual", "InversePerpetual", "LinearFutures", "InverseFutures"}
            valid = valid and not row.get("isPreListing") and str(row.get("symbolType") or "").lower() in {"", "innovation"}
            base, launch = row.get("baseCoin", ""), row.get("launchTime")
        elif exchange == "okx":
            valid = row.get("state") == "live" and row.get("instType") in {"SWAP", "FUTURES"}
            base, launch = str(row.get("instFamily") or row.get("uly") or "").split("-")[0], row.get("listTime")
        elif exchange == "bitget":
            valid = row.get("symbolStatus") == "normal" and row.get("symbolType") in {"perpetual", "delivery"}
            valid = valid and row.get("isRwa") != "YES"
            base, launch = row.get("baseCoin", ""), row.get("launchTime")
        elif exchange == "coinbase":
            valid = row.get("kind") == "future" and row.get("is_active") is True and row.get("state") == "open"
            valid = valid and row.get("underlying_type") == "crypto"
            base, launch = row.get("base_currency", ""), row.get("creation_timestamp")
        else:
            valid = row.get("in_delisting") is False and row.get("status") == "trading"
            valid = valid and str(row.get("contract_type") or "").lower() in {"", "crypto"}
            base, launch = str(row.get("name") or "").split("_")[0], row.get("launch_time")
        if launch not in (None, ""):
            try:
                valid = valid and float(launch) <= now * (1 if exchange == "gateio" else 1000)
            except (TypeError, ValueError):
                valid = False
        if valid and SYMBOL.fullmatch(base):
            result.add(base)
    return result


def fetch_contracts(fetch, exchange, now):
    if exchange == "bybit":
        bases = set()
        for category in ("linear", "inverse"):
            cursor, seen = "", set()
            for _ in range(12):
                params = {"category": category, "status": "Trading", "limit": 1000}
                if cursor:
                    params["cursor"] = cursor
                payload = fetch("https://api.bybit.com/v5/market/instruments-info?" + urlencode(params))
                bases.update(active_contracts(exchange, payload, now))
                cursor = str((payload.get("result") or {}).get("nextPageCursor") or "")
                if not cursor:
                    break
                if cursor in seen:
                    raise ValueError("futures_pagination_loop")
                seen.add(cursor)
            else:
                raise ValueError("futures_pagination_incomplete")
        return bases
    urls = {
        "binance": ["https://fapi.binance.com/fapi/v1/exchangeInfo", "https://dapi.binance.com/dapi/v1/exchangeInfo"],
        "okx": [f"https://www.okx.com/api/v5/public/instruments?instType={kind}" for kind in ("SWAP", "FUTURES")],
        "coinbase": [COINBASE_URL],
        "bitget": [f"https://api.bitget.com/api/v2/mix/market/contracts?productType={kind}-FUTURES" for kind in ("USDT", "USDC", "COIN")],
        "gateio": [f"https://api.gateio.ws/api/v4/futures/{settle}/contracts" for settle in ("usdt", "btc")],
    }
    bases = set()
    for url in urls[exchange]:
        bases.update(active_contracts(exchange, fetch(url), now))
    return bases


def collect_listings(fetch, boards, previous, now):
    previous = previous or {}
    names, own, references = {}, {}, {}
    for exchange, rows in boards.items():
        own[exchange] = {}
        for row in rows:
            symbol, name = row.get("symbol", ""), row.get("englishName", "")
            if not SYMBOL.fullmatch(symbol) or not name or row.get("assetIdentityConflict"):
                continue
            if name_key(name) == name_key(symbol) and symbol not in {"XRP", "EOS", "TRON", "NEAR", "PEPE", "BONK", "WIF", "ORDI"}:
                continue
            names.setdefault(symbol, set()).add(name)
            own[exchange].setdefault(symbol, set()).add(name)
            references.setdefault(symbol, []).append({**row, "referenceExchange": exchange})
    known = set(names)

    def collect(exchange):
        old = previous.get(exchange) or {}
        if (old.get("version") == 1 and isinstance(old.get("assetIds"), dict)
                and 0 <= now - int(old.get("checkedAt") or 0) < 600 and not old.get("error")):
            return exchange, old
        try:
            bases = fetch_contracts(fetch, exchange, now)
            if not bases:
                raise ValueError("empty_active_futures")
            prior_bases = old.get("bases") or []
            if len(prior_bases) >= 50 and len(bases) < len(prior_bases) * 0.7:
                raise ValueError("incomplete_futures_catalog")
            official_names = {}
            if exchange == "coinbase":
                identities = fetch("https://api.coinbase.com/v2/currencies/crypto").get("data")
                if not isinstance(identities, list):
                    raise ValueError("missing_coinbase_asset_identity")
                by_id = {asset.get("asset_id"): asset.get("name") for asset in identities
                         if isinstance(asset, dict) and asset.get("type") == "crypto" and asset.get("asset_id")}
                for item in fetch(COINBASE_URL).get("result", []):
                    name = by_id.get(item.get("base_currency_uuid"))
                    if name:
                        official_names.setdefault(item.get("base_currency"), set()).add(name)
            assets, asset_ids = {}, {}
            for raw in sorted(bases):
                symbol = underlying(raw, known)
                candidates = (official_names.get(raw) if exchange == "coinbase" else
                              own.get(exchange, {}).get(symbol) or names.get(symbol)) or set()
                # An ambiguous ticker is not evidence that both unrelated projects are listed.
                if not candidates or not all(same_name(symbol, a, b) for a in candidates for b in candidates):
                    continue
                refs = [row for row in references.get(symbol, [])
                        if any(same_name(symbol, name, row.get("englishName")) for name in candidates)]
                direct = [row for row in refs if row["referenceExchange"] == exchange]
                ids = {row["coingeckoId"] for row in (direct or refs)
                       if row.get("marketIdentityVerified") is True and row.get("coingeckoId")}
                if len(ids) > 1:
                    continue
                for name in sorted(candidates):
                    key = canonical(symbol, name)
                    assets.setdefault(key, []).append(name)
                    if ids:
                        asset_ids[key] = sorted(ids)
            return exchange, {"version": 1, "bases": sorted(bases), "assets": assets, "assetIds": asset_ids,
                              "observedAt": now, "checkedAt": now}
        except Exception as error:
            usable = old.get("version") == 1 and 0 <= now - int(old.get("observedAt") or 0) <= MAX_AGE
            return exchange, {**(old if usable else {"assets": {}, "bases": [], "observedAt": 0}),
                              "version": 1, "checkedAt": now, "error": f"{type(error).__name__}:{str(error)[:100]}"}

    with ThreadPoolExecutor(max_workers=3) as pool:
        return dict(pool.map(collect, EXCHANGES))
