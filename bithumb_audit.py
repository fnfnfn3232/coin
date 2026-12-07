"""Bithumb's public internal circulation is not an on-chain audit balance."""

import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

SOURCE = "bithumb_internal_supply"
BASE = "https://gw.bithumb.com/exchange"
KST = timezone(timedelta(hours=9))
SUPPLY_INTERVAL = 600
NETWORK_INTERVAL = 21600


def quantity(value):
    if isinstance(value, bool):
        return None
    text = str(value or "0") if value == 0 else str(value or "").strip()
    return text if re.fullmatch(r"\d{1,40}(?:\.\d{1,18})?", text) else None


def source_time(value, now):
    try:
        at = int(datetime.strptime(str(value), "%Y-%m-%d %H:%M:%S").replace(tzinfo=KST).timestamp())
        return at if 0 < at <= now + 60 else None
    except (ValueError, TypeError, OverflowError):
        return None


def internal_supply(payload, coin_type, now):
    row = payload.get("data") if isinstance(payload, dict) and payload.get("status") == 200 else None
    if not isinstance(row, dict) or row.get("coinType") != coin_type or row.get("mktType") != "C0100":
        raise ValueError("invalid_bithumb_internal_identity")
    amount, at = quantity(row.get("accumulationDepositAmt")), source_time(row.get("timestamp"), now)
    if amount is None or at is None:
        raise ValueError("invalid_bithumb_internal_supply")
    rate = str(row.get("depositChangeRate") or "0") if row.get("depositChangeRate") == 0 else str(row.get("depositChangeRate") or "")
    return {"quantity": amount, "sourceAt": at, "checkedAt": now,
            "changeRate": rate if re.fullmatch(r"-?\d{1,8}(?:\.\d{1,12})?", rate) else None}


def supported_networks(payload, coin_type, symbol):
    row = payload.get("data") if isinstance(payload, dict) and payload.get("status") == 200 else None
    if not isinstance(row, dict) or row.get("coinType") != coin_type or row.get("coinSymbol") != symbol:
        raise ValueError("invalid_bithumb_network_identity")
    values = row.get("networkInfoList")
    if not isinstance(values, list) or not values or len(values) > 40:
        raise ValueError("invalid_bithumb_networks")
    result = {}
    for item in values:
        key, name = str(item.get("networkKey") or ""), str(item.get("networkName") or "").strip()
        if (not re.fullmatch(r"N\d{4,8}", key) or not name or len(name) > 100
                or not isinstance(item.get("isDepositAvailable"), bool) or not isinstance(item.get("isWithdrawAvailable"), bool)):
            raise ValueError("invalid_bithumb_network")
        result[key] = {"key": key, "name": name, "deposit": item["isDepositAvailable"], "withdraw": item["isWithdrawAvailable"]}
    return list(result.values())


def collect_bithumb_audit(fetch, markets, previous=None, now=None):
    clock = (lambda: int(time.time())) if now is None else (lambda: now)
    previous = previous if isinstance(previous, dict) and previous.get("source") == SOURCE else {}
    prior = previous.get("assets") or {}
    listed = {row["symbol"]: row for row in markets if re.fullmatch(r"C\d{4,8}", str(row.get("coinType") or ""))
              and re.fullmatch(r"[A-Z0-9]{1,40}", str(row.get("symbol") or "")) and row.get("pair") == row["symbol"] + "/KRW"}

    def one(item):
        symbol, market = item
        coin_type = market["coinType"]
        old = prior.get(symbol) or {}
        old = old if old.get("coinType") == coin_type and old.get("englishName") == market.get("englishName") else {}
        result = {**old, "symbol": symbol, "coinType": coin_type, "englishName": market.get("englishName") or symbol}
        for kind in ("quantity", "networks"):
            checked = "checkedAt" if kind == "quantity" else "networksCheckedAt"
            interval = SUPPLY_INTERVAL if kind == "quantity" else NETWORK_INTERVAL
            if kind in old and 0 <= clock() - int(old.get(checked) or 0) < (60 if old.get(kind + "Error") else interval):
                continue
            try:
                if kind == "quantity":
                    supply = internal_supply(fetch(f"{BASE}/v1/trade/accumulation/deposit/{coin_type}-C0100"), coin_type, clock())
                    if supply["sourceAt"] < int(old.get("sourceAt") or 0):
                        raise ValueError("bithumb_source_time_regressed")
                    result.update(supply)
                else:
                    result.update(networks=supported_networks(fetch(f"{BASE}/v1/coin-inout/info/{coin_type}"), coin_type, symbol), networksCheckedAt=clock())
                result.pop(kind + "Error", None)
            except Exception:
                result[kind + "Error"] = True
        return symbol, result

    with ThreadPoolExecutor(max_workers=6) as executor:
        assets = dict(executor.map(one, listed.items()))
    return {"source": SOURCE, "checkedAt": clock(), "assets": assets}
