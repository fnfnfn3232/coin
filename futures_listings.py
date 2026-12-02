"""Compact, server-refreshed futures listing evidence for spot market rows."""

import re
import json
from pathlib import Path
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode

from robinhood_market import name_key, same_name
from urllib.parse import urlsplit

EXCHANGES = ("binance", "bybit", "okx", "coinbase", "bitget", "gateio")
SYMBOL = re.compile(r"[A-Z0-9]{1,40}")
CATALOG_VERSION = 2
MATCHING_VERSION = 3
NAME_ALIASES = json.loads(Path(__file__).with_name("futures-listing-aliases.json").read_text(encoding="utf-8"))
COINBASE_URL = "https://drb.coinbase.com/api/v2/public/get_instruments?currency=any&kind=future&expired=false"


def listing_quote(exchange):
    return "USDC" if exchange == "coinbase" else "USDT"


def listing_names_match(symbol, first, second):
    if same_name(symbol, first, second):
        return True
    group = NAME_ALIASES.get(symbol) or []
    return name_key(first) in group and name_key(second) in group


def contract_link(exchange, contract, perpetual=True):
    if not re.fullmatch(r"[A-Z0-9][A-Z0-9_.-]{0,100}", contract):
        return ""
    if exchange == "binance":
        return f"https://www.binance.com/en/futures/{contract}"
    if exchange == "bybit":
        return f"https://www.bybit.com/trade/{'usdt' if perpetual else 'futures/usdt'}/{contract}"
    if exchange == "okx":
        return f"https://www.okx.com/trade-{'swap' if perpetual else 'futures'}/{contract.lower()}"
    if exchange == "coinbase":
        return f"https://www.deribit.com/main#/futures?tab={contract}"
    if exchange == "bitget":
        return f"https://www.bitget.com/futures/usdt/{contract}"
    if exchange == "gateio":
        return f"https://www.gate.com/futures/USDT/{contract}"
    return ""


def remember_market(markets, base, exchange, contract, perpetual=True):
    url = contract_link(exchange, contract, perpetual)
    if markets is not None and url:
        candidate = (0 if perpetual else 1, url)
        if base not in markets or candidate < markets[base]:
            markets[base] = candidate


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
    if raw == "1000NEIROCTO" and "NEIRO" in known:
        return "NEIRO"
    if raw in known:
        return raw
    for prefix in ("1000000", "10000", "1000"):
        if raw.startswith(prefix) and raw[len(prefix):] in known:
            return raw[len(prefix):]
    return raw


def active_contracts(exchange, payload, now, markets=None):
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
            valid = valid and row.get("quoteAsset") == "USDT" and row.get("marginAsset") == "USDT"
            base, launch = row.get("baseAsset", ""), row.get("onboardDate")
            contract, perpetual = str(row.get("symbol") or ""), row.get("contractType") == "PERPETUAL"
            valid = valid and contract.startswith(base + "USDT")
        elif exchange == "bybit":
            valid = row.get("status") == "Trading" and row.get("contractType") in {
                "LinearPerpetual", "LinearFutures"}
            valid = valid and not row.get("isPreListing") and str(row.get("symbolType") or "").lower() in {"", "innovation"}
            valid = valid and row.get("quoteCoin") == "USDT" and row.get("settleCoin") == "USDT"
            base, launch = row.get("baseCoin", ""), row.get("launchTime")
            contract, perpetual = str(row.get("symbol") or ""), row.get("contractType") == "LinearPerpetual"
            valid = valid and contract.startswith(base + "USDT")
        elif exchange == "okx":
            valid = row.get("state") == "live" and row.get("instType") in {"SWAP", "FUTURES"}
            valid = valid and str(row.get("instCategory") or "1") == "1"
            base, launch = str(row.get("instFamily") or row.get("uly") or "").split("-")[0], row.get("listTime")
            contract, perpetual = str(row.get("instId") or ""), row.get("instType") == "SWAP"
            valid = valid and row.get("settleCcy") == "USDT" and row.get("ctType") == "linear"
            valid = valid and contract.startswith(base + "-USDT-")
        elif exchange == "bitget":
            valid = row.get("symbolStatus") == "normal" and row.get("symbolType") in {"perpetual", "delivery"}
            valid = valid and row.get("isRwa") != "YES"
            valid = valid and row.get("quoteCoin") == "USDT" and "USDT" in (row.get("supportMarginCoins") or [])
            base, launch = row.get("baseCoin", ""), row.get("launchTime")
            contract, perpetual = str(row.get("symbol") or ""), row.get("symbolType") == "perpetual"
            valid = valid and contract.startswith(base + "USDT")
        elif exchange == "coinbase":
            valid = row.get("kind") == "future" and row.get("is_active") is True and row.get("state") == "open"
            valid = valid and row.get("underlying_type") == "crypto"
            valid = valid and row.get("quote_currency") == "USDC" and row.get("settlement_currency") == "USDC" and row.get("instrument_type") == "linear"
            base, launch = row.get("base_currency", ""), row.get("creation_timestamp")
            contract, perpetual = str(row.get("instrument_name") or ""), row.get("settlement_period") == "perpetual"
            valid = valid and contract.startswith(base + "_USDC-")
        else:
            valid = row.get("in_delisting") is False and row.get("status") == "trading"
            valid = valid and str(row.get("contract_type") or "").lower() in {"", "crypto"}
            base, launch = str(row.get("name") or "").split("_")[0], row.get("launch_time")
            contract, perpetual = str(row.get("name") or ""), True
            valid = valid and contract == base + "_USDT"
        if launch not in (None, ""):
            try:
                valid = valid and float(launch) <= now * (1 if exchange == "gateio" else 1000)
            except (TypeError, ValueError):
                valid = False
        if valid and SYMBOL.fullmatch(base) and contract_link(exchange, contract, perpetual):
            result.add(base)
            remember_market(markets, base, exchange, contract, perpetual)
    return result


def fetch_contracts(fetch, exchange, now, markets=None):
    if exchange == "bybit":
        bases = set()
        for category in ("linear",):
            cursor, seen = "", set()
            for _ in range(12):
                params = {"category": category, "status": "Trading", "limit": 1000}
                if cursor:
                    params["cursor"] = cursor
                payload = fetch("https://api.bybit.com/v5/market/instruments-info?" + urlencode(params))
                bases.update(active_contracts(exchange, payload, now, markets))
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
        "binance": ["https://fapi.binance.com/fapi/v1/exchangeInfo"],
        "okx": [f"https://www.okx.com/api/v5/public/instruments?instType={kind}" for kind in ("SWAP", "FUTURES")],
        "coinbase": [COINBASE_URL],
        "bitget": ["https://api.bitget.com/api/v2/mix/market/contracts?productType=USDT-FUTURES"],
        "gateio": ["https://api.gateio.ws/api/v4/futures/usdt/contracts"],
    }
    bases = set()
    for url in urls[exchange]:
        bases.update(active_contracts(exchange, fetch(url), now, markets))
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
            names.setdefault(symbol, set()).add(name)
            own[exchange].setdefault(symbol, set()).add(name)
            references.setdefault(symbol, []).append({**row, "referenceExchange": exchange})
    known = set(names)

    def collect(exchange):
        old = previous.get(exchange) or {}
        if old.get("version") != CATALOG_VERSION or old.get("quoteAsset") != listing_quote(exchange):
            old = {}
        if (old.get("matchingVersion") == MATCHING_VERSION and isinstance(old.get("assetIds"), dict) and isinstance(old.get("links"), dict) and (exchange != "okx" or old.get("cryptoOnly") is True)
                and 0 <= now - int(old.get("checkedAt") or 0) < 600 and not old.get("error")):
            return exchange, old
        try:
            source, observed_at, fallback_ids, fallback_names = "official", now, {}, {}
            markets = {}
            try:
                bases = fetch_contracts(fetch, exchange, now, markets)
            except Exception:
                if exchange not in {"binance", "bybit"}:
                    raise
                markets.clear()
                try:
                    bases, fallback_names, observed_at = cmc_contracts(fetch, exchange, now, markets)
                    source = "coinmarketcap_recent_derivatives"
                except Exception:
                    markets.clear()
                    bases, fallback_ids, observed_at = fallback_contracts(fetch, exchange, now, markets)
                    source = "coingecko_recent_derivatives"
            if not bases:
                raise ValueError("empty_active_futures")
            prior_bases = old.get("bases") or []
            same_catalog = old.get("source") == source and (exchange != "okx" or old.get("cryptoOnly") is True)
            if same_catalog and len(prior_bases) >= 50 and len(bases) < len(prior_bases) * 0.7:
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
            assets, asset_ids, asset_markets, unresolved = {}, {}, {}, {}
            for raw in sorted(bases):
                symbol = underlying(raw, known)
                # Some active Coinbase underlyings are absent from its spot asset API.
                # Fall back to cross-board identity only when names and verified IDs agree below.
                if raw == "BEAM" and fallback_names.get(raw) and "BEAMX" in known:
                    symbol = "BEAMX"
                candidates = (fallback_names.get(raw) or official_names.get(raw)
                              or own.get(exchange, {}).get(symbol) or names.get(symbol) or set())
                if fallback_names and not any(listing_names_match(symbol, name, row.get("englishName"))
                                              for name in candidates for row in references.get(symbol, [])):
                    unresolved[raw] = sorted(candidates)
                    continue
                verified_ids = fallback_ids.get(raw) or set()
                verified_rows = [row for row in references.get(symbol, []) if row.get("coingeckoId") in verified_ids]
                if verified_rows:
                    candidates = {row["englishName"] for row in verified_rows}
                # An ambiguous ticker is not evidence that both unrelated projects are listed.
                if not candidates or not all(listing_names_match(symbol, a, b) for a in candidates for b in candidates):
                    continue
                refs = [row for row in references.get(symbol, [])
                        if any(listing_names_match(symbol, name, row.get("englishName")) for name in candidates)]
                direct = [row for row in refs if row["referenceExchange"] == exchange]
                ids = verified_ids or {row["coingeckoId"] for row in (direct or refs)
                                      if row.get("marketIdentityVerified") is True and row.get("coingeckoId")}
                if len(ids) > 1:
                    continue
                for name in sorted(candidates):
                    key = canonical(symbol, name)
                    if raw not in markets:
                        continue
                    accepted = {name, *(row["englishName"] for row in refs if listing_names_match(symbol, name, row["englishName"]))}
                    assets[key] = sorted(set(assets.get(key, [])) | accepted)
                    if key not in asset_markets or markets[raw] < asset_markets[key]:
                        asset_markets[key] = markets[raw]
                    if ids:
                        asset_ids[key] = sorted(ids)
            return exchange, {"version": CATALOG_VERSION, "matchingVersion": MATCHING_VERSION, "quoteAsset": listing_quote(exchange), "links": {key: item[1] for key, item in asset_markets.items()},
                              "bases": sorted(bases), "assets": assets, "assetIds": asset_ids, "unresolved": unresolved,
                              "observedAt": observed_at, "checkedAt": now, "source": source, "cryptoOnly": True}
        except Exception as error:
            observed_at = old.get("observedAt")
            usable = (old.get("version") == CATALOG_VERSION and isinstance(observed_at, (int, float))
                      and 0 < observed_at <= now + 60 and isinstance(old.get("assets"), dict)
                      and isinstance(old.get("links"), dict))
            return exchange, {**(old if usable else {"assets": {}, "bases": [], "observedAt": 0}),
                              "version": CATALOG_VERSION, "quoteAsset": listing_quote(exchange), "checkedAt": now, "error": f"{type(error).__name__}:{str(error)[:100]}"}

    with ThreadPoolExecutor(max_workers=3) as pool:
        return dict(pool.map(collect, EXCHANGES))


def cmc_contracts(fetch, exchange, now, markets=None):
    exchange_id = {"binance": 270, "bybit": 521}[exchange]
    bases, names, times = set(), {}, []
    for start in range(1, 8001, 1000):
        payload = fetch(f"https://api.coinmarketcap.com/data-api/v3/exchange/market-pairs/latest?id={exchange_id}&start={start}&limit=1000&category=perpetual")
        data = payload.get("data") if isinstance(payload, dict) else None
        rows = data.get("marketPairs") if isinstance(data, dict) else None
        if not isinstance(rows, list) or not rows:
            raise ValueError("invalid_cmc_derivatives")
        for row in rows:
            base, name = str(row.get("baseSymbol") or "").upper(), str(row.get("baseCurrencyName") or "")
            if (row.get("exchangeId") != exchange_id or row.get("category") != "perpetual" or row.get("quoteSymbol") != "USDT"
                    or not SYMBOL.fullmatch(base) or not name or len(name) > 120 or not row.get("baseCurrencyId")):
                continue
            try:
                clock = datetime.fromisoformat(str(row.get("lastUpdated") or "").replace("Z", "+00:00"))
                if clock.tzinfo is None:
                    continue
                at = clock.timestamp()
                host = urlsplit(str(row.get("marketUrl") or "")).hostname or ""
                if not (0 < at <= now + 60 and now - at <= 900) or host not in {
                    f"www.{exchange}.com", f"{exchange}.com"}:
                    continue
            except (ValueError, TypeError):
                continue
            contract = str(row.get("derivativeTickerId") or "")
            if not re.fullmatch(r"[A-Z0-9]+USDT", contract):
                continue
            bases.add(base)
            remember_market(markets, base, exchange, contract)
            names.setdefault(base, set()).add(name)
            times.append(int(at))
        if start + len(rows) > int(data.get("numMarketPairs") or 0):
            break
    else:
        raise ValueError("cmc_futures_pagination_incomplete")
    if not bases:
        raise ValueError("no_recent_cmc_derivatives")
    return bases, names, min(times)


def fallback_contracts(fetch, exchange, now, markets=None):
    exchange_id = {"binance": "binance_futures", "bybit": "bybit"}[exchange]
    payload = fetch(f"https://api.coingecko.com/api/v3/derivatives/exchanges/{exchange_id}?include_tickers=all")
    rows = payload.get("tickers") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise ValueError("invalid_derivatives_fallback")
    bases, ids, times = set(), {}, []
    for row in rows:
        if not isinstance(row, dict) or row.get("rwa_id") or row.get("target") != "USDT":
            continue
        base, asset_id = str(row.get("base") or ""), str(row.get("coin_id") or "")
        if not SYMBOL.fullmatch(base) or not re.fullmatch(r"[a-z0-9-]{1,120}", asset_id):
            continue
        try:
            at = float(row.get("last_traded") or row.get("last_traded_at") or 0)
            expiry = float(row.get("expired_at") or 0)
            kind = row.get("contract_type")
            if not (0 < at <= now + 60 and now - at <= 900
                    and ((kind == "perpetual" and not expiry) or (kind == "futures" and expiry > now))):
                continue
            host = urlsplit(str(row.get("trade_url") or "")).hostname or ""
            if host not in ({"www.binance.com", "binance.com"} if exchange == "binance" else {"www.bybit.com", "bybit.com"}):
                continue
        except (ValueError, TypeError):
            continue
        contract = str(row.get("symbol") or "")
        if not re.fullmatch(r"[A-Z0-9]+USDT(?:[_-][A-Z0-9-]+)?", contract):
            continue
        bases.add(base)
        remember_market(markets, base, exchange, contract, kind == "perpetual")
        ids.setdefault(base, set()).add(asset_id)
        times.append(int(at))
    if not bases:
        raise ValueError("no_recent_derivatives_fallback")
    return bases, ids, min(times)
