"""Verified KRW trading starts from Bithumb's official market catalog."""

import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
MARKET_CATALOG = "https://gw.bithumb.com/exchange/v1/comn/intro"


def market_starts(payload):
    if not isinstance(payload, dict) or payload.get("status") != 200:
        raise ValueError("invalid_bithumb_market_catalog")
    rows = ((payload.get("data") or {}).get("coinsOnMarketList") or {}).get("C0100")
    if not isinstance(rows, list) or not rows:
        raise ValueError("missing_bithumb_krw_catalog")
    result, conflicts = {}, set()
    for row in rows:
        if (not isinstance(row, dict) or row.get("crncCd") != "C0100" or row.get("canTrade") is not True
                or not re.fullmatch(r"[A-Z0-9]{1,30}", str(row.get("coinSymbol") or ""))
                or not re.fullmatch(r"C\d{4,8}", str(row.get("coinType") or ""))):
            continue
        try:
            sell, buy = [datetime.strptime(str(row.get(key) or ""), "%Y-%m-%d %H:%M:%S").replace(tzinfo=KST)
                         for key in ("sellOpenDate", "buyOpenDate")]
        except ValueError:
            continue
        # Pre-2025 entries commonly use 1900 as a sentinel, not a listing day.
        if sell.year < 2000 or not timedelta(0) <= buy - sell <= timedelta(hours=1):
            continue
        pair = row["coinSymbol"] + "/KRW"
        if pair in conflicts:
            continue
        if pair in result and result[pair]["coinType"] != row["coinType"]:
            conflicts.add(pair)
            result.pop(pair)
            continue
        result[pair] = {
            "date": sell.date().isoformat(), "at": int(sell.timestamp()), "url": MARKET_CATALOG,
            "source": "bithumb_market_open", "coinType": row["coinType"],
            "englishName": str(row.get("coinNameEn") or row["coinSymbol"]),
        }
    return result


def archived_bithumb_dates():
    try:
        payload = json.loads(Path(__file__).with_name("bithumb-listing-history.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if (not isinstance(payload, dict) or payload.get("version") != 1 or payload.get("source") != "bithumb_official_trading_starts"
            or not isinstance(payload.get("items"), dict)):
        return {}
    result = {}
    for pair, entry in payload["items"].items():
        if not re.fullmatch(r"[A-Z0-9]{1,30}/KRW", pair) or not isinstance(entry, dict):
            continue
        try:
            date = datetime.strptime(entry.get("date", ""), "%Y-%m-%d").date().isoformat()
            if date[:2] != "20" or (entry.get("at") is not None and datetime.fromtimestamp(entry["at"], KST).date().isoformat() != date):
                continue
        except (ValueError, TypeError, OverflowError, OSError):
            continue
        notice = re.fullmatch(r"https://feed\.bithumb\.com/notice/\d+", str(entry.get("url", "")))
        catalog = (entry.get("url") == MARKET_CATALOG and entry.get("source") == "bithumb_market_open"
                   and re.fullmatch(r"C\d{4,8}", str(entry.get("coinType", ""))))
        if notice or catalog:
            result[pair] = entry
    return result
