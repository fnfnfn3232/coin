"""Verified spot trading dates and pair-scoped exchange notices."""

import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from html import unescape
from pathlib import Path
from upbit_listing_dates import archived_upbit_dates, parse_upbit_listing
from bithumb_listing_dates import MARKET_CATALOG as BITHUMB_MARKET_CATALOG, archived_bithumb_dates, market_starts

KST = timezone(timedelta(hours=9))
PAIR = r"[A-Z0-9]{1,30}"
BYBIT = "https://announcements.bybit.com"
BINANCE_CMS = "https://www.binance.com/bapi/composite/v1/public/cms/article"
UPBIT = "https://pub-info.upbit.com/api/v1/announcements"
UPBIT_BACKUP = "https://api-manager.upbit.com/api/v1/announcements"
COINBASE = "https://status.exchange.coinbase.com/api/v2/incidents.json"
BITGET_SYMBOLS = "https://api.bitget.com/api/v2/spot/public/symbols"
BITGET_LABELS = "https://www.bitget.com/v1/mix/symbol/getAllSymbolV2?languageType=0&md5="
BITHUMB_NOTICES = "https://gw.bithumb.com/feed/v2/customer-support/articles/notices/recent?count=20"
LISTING_INTERVAL = 6 * 3600
UPBIT_LISTING_INTERVAL = 300
LISTING_RETRY_INTERVAL = 60
RISK_INTERVAL = 600

# Official articles with day-level precision, including Robinhood US re-listings.
REVIEWED_DATES = {
    "binance": (
        ("2017-08-17", "https://www.binance.com/en/support/announcement/detail/115001094331", ("BTC/USDT", "ETH/USDT")),
        ("2017-11-06", "https://www.binance.com/en/support/announcement/detail/115002584432", ("BNB/USDT",)),
        ("2023-05-03", "https://www.binance.com/en/support/announcement/detail/926445f1d3ef4fdbb2c505dc1fe4e741", ("SUI/USDT",)),
    ),
    "coinbase": (
        ("2015-01-26", "https://www.coinbase.com/blog/coinbase-launches-first-regulated-bitcoin-exchange-in-the-u-s", ("BTC/USD",)),
        ("2016-05-24", "https://www.coinbase.com/blog/coinbase-exchange-is-now-gdax-adds-ether-trading", ("ETH/USD",)),
    ),
    "bithumb": (
        ("2026-03-20", "https://feed.bithumb.com/notice/1652367", ("PHA/KRW",)),
        ("2025-06-10", "https://feed.bithumb.com/notice/1648786", ("WIF/KRW", "POKT/KRW")),
        ("2026-11-10", "https://feed.bithumb.com/notice/1655585", ("HYPE/KRW", "CARDS/KRW")),
        ("2026-11-05", "https://feed.bithumb.com/notice/1655524", ("MAGMA/KRW",)),
    ),
    "robinhood": (
        ("2024-11-13", "https://robinhood.com/newsroom/robinhood-crypto-expands-offering-with-solana-sol-pepe-pepe-cardano-ada-amp-xrp-xrp-for-u-s-customers/",
         ("SOL/USD", "PEPE/USD", "ADA/USD", "XRP/USD")),
        ("2018-08-06", "https://robinhood.com/newsroom/ethereum-classic-is-now-on-robinhood-crypto/", ("ETC/USD",)),
        ("2018-07-12", "https://robinhood.com/newsroom/litecoin-and-bitcoin-cash-now-on-robinhood-crypto/", ("LTC/USD", "BCH/USD")),
    ),
}

# Initial coverage verified against the trading-start table in each official notice.
UPBIT_REVIEWED_STARTS = (
    (6758, 1794290400, "HYPE", "KRW BTC USDT"),
    (6739, 1793863800, "CARDS", "KRW BTC USDT"),
    (6687, 1792587600, "AXIS", "KRW BTC USDT"),
    (6675, 1792400400, "CT", "KRW BTC USDT"),
    (6645, 1791538200, "KAIA", "KRW BTC USDT"),
    (6644, 1791435600, "PONS", "KRW BTC USDT"),
    (6635, 1790924400, "POD", "KRW BTC USDT"),
    (6618, 1790582400, "CASHCAT", "KRW BTC USDT"),
    (6580, 1789614000, "PYUSD JPYC", "KRW BTC USDT"),
    (6560, 1789020000, "REZ", "USDT"),
    (6558, 1788870600, "HEMI USELESS", "BTC USDT"),
    (6555, 1788845400, "CP", "KRW BTC USDT"),
)


def ms_timestamp(value):
    value = str(value or "")
    return int(value) // 1000 if re.fullmatch(r"1[0-9]{12}", value) else None


def iso_timestamp(value):
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return int(parsed.timestamp()) if parsed.tzinfo is not None else None
    except (ValueError, AttributeError, OverflowError):
        return None


def kst_date(at):
    return datetime.fromtimestamp(at, KST).date().isoformat()


def trading_date(at, url):
    return {"date": kst_date(at), "at": at, "url": url}


class NoticeBlocks(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.blocks = []
        self.text = []
        self.feed(source)
        self.flush()

    def flush(self):
        value = " ".join("".join(self.text).split())
        if value:
            self.blocks.append(value)
        self.text.clear()

    def handle_starttag(self, tag, attrs):
        if tag in ("p", "li", "h2", "h3", "br", "tr"):
            self.flush()
        if tag in ("td", "th"):
            self.text.append(" | ")

    def handle_endtag(self, tag):
        if tag in ("p", "li", "h2", "h3", "tr"):
            self.flush()

    def handle_data(self, data):
        self.text.append(data)


def next_props(html):
    data = re.search(r'<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    if not data:
        raise ValueError("missing_notice_page_data")
    return json.loads(data[1])["props"]["pageProps"]


def english_utc(text):
    match = re.search(r"\b([A-Z][a-z]{2,8}) (\d{1,2}), (\d{4}),? (\d{1,2}:\d\d)\s*([AP]M)\s+UTC\b", text, re.I)
    if not match:
        return None
    try:
        month, day, year, clock, period = match.groups()
        value = f"{month[:3]} {day} {year} {clock} {period}"
        return int(datetime.strptime(value, "%b %d %Y %I:%M %p").replace(tzinfo=timezone.utc).timestamp())
    except ValueError:
        return None


def parse_bybit_listing(title, blocks, url):
    match = re.match(rf"^Bybit to List .+? \(({PAIR})\)\s+on Spot\b", title)
    if not match:
        return {}
    base = match[1]
    if not any(re.search(rf"(?<![A-Z0-9]){base}\s*/\s*USDT\b", line) for line in blocks):
        return {}
    for line in blocks:
        if re.match(rf"^{base} (?:Listing|Trading)(?: Time)?:", line, re.I):
            if at := english_utc(line):
                return {f"{base}/USDT": trading_date(at, url)}
    return {}


def parse_bybit_delisting(title, blocks, url, now):
    if not re.match(r"^Bybit to Delist\b", title, re.I) or re.search(r"\b(?:postpone|cancel|update)\w*\b", title, re.I):
        return {}
    for index, line in enumerate(blocks[:-1]):
        if not re.search(r"\bdelist the following Spot trading pairs\b", line, re.I):
            continue
        at = english_utc(line)
        if not at or not now < at < now + 90 * 86400:
            continue
        # The list immediately after the trading deadline is authoritative, not later margin/withdrawal sections.
        result = {}
        for row in blocks[index + 1:index + 12]:
            tokens = [token.strip() for token in re.split(r"[,;、]", row)]
            if not all(re.fullmatch(rf"{PAIR}(?:\s*/\s*{PAIR})?", token) for token in tokens):
                break
            for token in tokens:
                if match := re.fullmatch(rf"({PAIR}?)\s*/?\s*USDT", token):
                    result[f"{match[1]}/USDT"] = {"at": at, "url": url}
        return result
    return {}


def bybit_content_lines(article):
    if article.get("content_html"):
        return NoticeBlocks(article["content_html"]).blocks

    def node_text(node):
        return str(node.get("text") or "") + "".join(node_text(child) for child in node.get("children", []))

    doc = (article.get("content") or {}).get("json") or {}
    return [" ".join(value.split()) for node in doc.get("children", []) if (value := node_text(node)).strip()]


def bybit_records(fetch_html, category, now, history_page=7):
    output = {}
    seen = set()
    pages = (1, 2) if category == "delistings" else (*range(1, 7), *range(history_page, history_page + 3))
    for page in pages:
        records = next_props(fetch_html(f"{BYBIT}/en/?category={category}&page={page}"))["articleInitEntity"]["list"]
        for item in records:
            path = str(item.get("url") or "")
            title = str(item.get("title") or "")
            listing = category == "new_crypto"
            eligible = (re.match(r"^Bybit to List .+? \([A-Z0-9]+\)\s+on Spot\b", title) if listing
                        else re.match(r"^Bybit to Delist\b", title, re.I) and not re.search(r"\b(?:margin|contract|perpetual|futures)\b", title, re.I))
            if not eligible or path in seen or not re.fullmatch(r"/article/[a-z0-9-]+--art[a-z0-9]+/", path):
                continue
            if len(seen) >= 12:
                break
            seen.add(path)
            url = BYBIT + "/en" + path
            article = next_props(fetch_html(url))["articleDetail"]
            lines = bybit_content_lines(article)
            if not lines:
                continue
            entries = parse_bybit_listing(article["title"], lines, url) if listing else parse_bybit_delisting(article["title"], lines, url, now)
            for pair, entry in entries.items():
                output.setdefault(pair, entry)
    return output


class UpbitDateBatch(dict):
    def __init__(self, *args, incomplete=False):
        super().__init__(*args)
        self.incomplete = incomplete


def upbit_dates(fetch, source=None, now=None):
    if source is not None:
        try:
            return relayed_upbit_dates(source, now)
        except (ValueError, TypeError, KeyError):
            pass
    last_error = None
    partial = UpbitDateBatch(incomplete=True)
    for endpoint in (UPBIT, UPBIT_BACKUP):
        try:
            result = upbit_dates_from_endpoint(fetch, endpoint)
            partial.update(result)
            if not result.incomplete:
                return UpbitDateBatch(partial)
        except Exception as error:
            last_error = error
    if partial:
        return partial
    raise last_error or ValueError("upbit_listing_details_unavailable")


def relayed_upbit_dates(source, now):
    if (not isinstance(source, dict) or source.get("version") != 1 or source.get("source") not in {UPBIT, UPBIT_BACKUP}
            or not isinstance(source.get("checkedAt"), (int, float)) or now is None
            or not -60 <= now - source["checkedAt"] / 1000 <= 900
            or not isinstance(source.get("notices"), list) or len(source["notices"]) > 12
            or not isinstance(source.get("incomplete"), bool)):
        raise ValueError("invalid_upbit_listing_source")
    result = UpbitDateBatch(incomplete=source["incomplete"])
    for item in source["notices"]:
        if not isinstance(item, dict):
            raise ValueError("invalid_upbit_listing_document")
        id_ = str(item.get("id") or "")
        at = iso_timestamp(item.get("first_listed_at"))
        if (not id_.isdigit() or not at or not isinstance(item.get("body"), str)
                or not isinstance(item.get("title"), str) or len(item["body"]) > 512000):
            raise ValueError("invalid_upbit_listing_document")
        parsed = parse_upbit_listing(item["body"], datetime.fromtimestamp(at, KST),
                                     f"https://www.upbit.com/service_center/notice?id={id_}", item["title"])
        if not parsed:
            result.incomplete = True
        for pair, entry in parsed.items():
            if entry["date"] >= result.get(pair, {}).get("date", ""):
                result[pair] = entry
    return result


def upbit_dates_from_endpoint(fetch, endpoint):
    notices = []
    incomplete = False
    for page in (1, 2, 3):
        try:
            notices.extend(fetch(f"{endpoint}?os=web&page={page}&per_page=20&category=trade")["data"]["notices"])
        except Exception:
            if page == 1:
                raise
            incomplete = True
    try:
        notices.extend(fetch(f"{endpoint}?os=web&page=1&per_page=20&category=all")["data"]["notices"])
    except Exception:  # A secondary category outage must not discard the trading feed.
        pass
    notices = sorted({item.get("id"): item for item in notices}.values(),
                     key=lambda item: iso_timestamp(item.get("first_listed_at") or item.get("listed_at")) or 0, reverse=True)
    if not notices:
        raise ValueError("empty_upbit_listing_feed")
    output = UpbitDateBatch()
    eligible = [item for item in notices if re.search(r"신규 거래지원|마켓 디지털 자산 추가|마켓 오픈 이벤트", item.get("title", ""))
                and not re.search(r"주년", item.get("title", ""))]
    for item in eligible[:12]:
        id_ = str(item.get("id") or "")
        if not id_.isdigit():
            continue
        try:
            detail = fetch(f"{endpoint}/{id_}?os=web")["data"]
        except Exception:
            incomplete = True
            continue
        at = iso_timestamp(detail.get("first_listed_at") or item.get("first_listed_at") or item.get("listed_at"))
        if not at:
            incomplete = True
            continue
        url = f"https://www.upbit.com/service_center/notice?id={id_}"
        parsed = parse_upbit_listing(detail.get("body") or "", datetime.fromtimestamp(at, KST), url, detail.get("title") or item.get("title") or "")
        if not parsed:
            incomplete = True
        for pair, entry in parsed.items():
            output.setdefault(pair, entry)
    output.incomplete = incomplete
    return output


def parse_bithumb_listing(body, url):
    result = {}
    symbol = None
    for line in NoticeBlocks(body).blocks:
        if match := re.fullmatch(rf"\[\s*[^\[]+?\(({PAIR})\)\s*거래지원\s*\]", line):
            symbol = match[1]
        if not symbol:
            continue
        if match := re.match(r"^(?:\*\s*)?거래\s*개시\s*시점\s*:\s*(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\b", line):
            try:
                value = datetime(*map(int, match.groups()), tzinfo=KST).date().isoformat()
            except ValueError:
                continue
            result[f"{symbol}/KRW"] = {"date": value, "url": url}
            symbol = None
    return result


def bithumb_dates(fetch, fetch_html):
    try:
        output = market_starts(fetch(BITHUMB_MARKET_CATALOG))
    except Exception:
        output = {}
    try:
        notices = fetch(BITHUMB_NOTICES)["data"]
    except Exception:
        if output:
            return output
        raise
    failed = False
    for item in [row for row in notices if row.get("categoryName1") == "마켓 추가"][:8]:
        url = str(item.get("pcUrl") or "")
        if not re.fullmatch(r"https://feed\.bithumb\.com/notice/\d+", url) or "원화 마켓 추가" not in item.get("title", ""):
            continue
        if any(url == seed_url for _, seed_url, _ in REVIEWED_DATES["bithumb"]):
            continue
        try:
            for pair, entry in parse_bithumb_listing(fetch_html(url), url).items():
                previous = output.get(pair)
                if previous and previous["date"] == entry["date"]:
                    output[pair] = {**previous, "url": url}
                elif not previous or entry["date"] > previous["date"]:
                    output[pair] = entry
        except Exception:  # Keep valid notices when the CDN rejects only some articles.
            failed = True
    if failed and not output:
        raise ValueError("bithumb_listing_details_unavailable")
    return output


def binance_text(node):
    if node.get("node") == "text":
        return node.get("text", "")
    text = "".join(binance_text(child) for child in node.get("child", []))
    return text + ("\n" if node.get("tag") in {"p", "li", "br", "tr", "h2", "h3"} else "")


def parse_binance_listing(article):
    code = str(article.get("code") or "")
    if not re.fullmatch(r"(?:[0-9a-f]{32}|\d{9,15})", code):
        return {}
    body = article.get("body") or ""
    try:
        tree = json.loads(body)
        lines = [binance_text(block) for block in tree.get("child", [])]
    except (ValueError, AttributeError, TypeError):
        lines = NoticeBlocks(body).blocks
    output = {}
    for index, line in enumerate(lines):
        line = unescape(line)
        if not re.search(r"\btrading\b", line, re.I) or re.search(r"\b(?:futures|margin|perpetual|options)\b", line, re.I):
            continue
        start = re.search(r"\b(?:open|start|enable|commence|launch)\w*\s+(?:spot\s+)?trading\b(?!\s+bots?\b)|\bstart\s+[A-Z0-9]+/USDT\b|\bwill (?:then )?list\b|\btrading start time\b", line, re.I)
        if not start:
            continue
        date_text = line[start.end():]
        match = re.search(r"(20\d{2})[-/](\d{1,2})[-/](\d{1,2})(?:\s+at)?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?\s*\(?UTC\)?", date_text, re.I)
        if match:
            try:
                year, month, day, hour, minute = map(int, match.groups()[:5])
                if match[6]:
                    if not 0 <= hour <= 12:
                        continue
                    hour = hour % 12 + (12 if match[6].upper() == "PM" else 0)
                at = int(datetime(year, month, day, hour, minute, tzinfo=timezone.utc).timestamp())
            except ValueError:
                continue
        else:
            legacy = re.search(r"(\d{1,2})(?::(\d{2}))?\s*(am|pm)\.?\s*([A-Za-z]+)\s+(\d{1,2}),?\s+(20\d{2}).*?Beijing Time", date_text, re.I)
            if not legacy:
                continue
            try:
                hour = int(legacy[1]) % 12 + (12 if legacy[3].lower() == "pm" else 0)
                month = datetime.strptime(legacy[4][:3], "%b").month
                at = int(datetime(int(legacy[6]), month, int(legacy[5]), hour, int(legacy[2] or 0),
                                  tzinfo=timezone(timedelta(hours=8))).timestamp())
            except ValueError:
                continue
        pairs_text = line
        if not re.search(rf"\b{PAIR}/USDT\b", pairs_text):
            pairs_text = ""
            for candidate in lines[index + 1:index + 4]:
                next_line = re.match(r"^\s*New Spot Trading Pairs?:\s*(.+)", unescape(candidate), re.I)
                if next_line:
                    pairs_text = next_line[1]
                    break
        if not pairs_text:
            base = re.search(r"(?i:\bwill (?:then )?list)\s+([A-Z0-9]+)\s+(?i:at)\b", line)
            quotes = re.search(r"\bopen trading against ([A-Z0-9,\s]+) pairs\b", line, re.I)
            if base and quotes and re.search(r"\bUSDT\b", quotes[1]):
                pairs_text = f"{base[1]}/USDT"
        for pair in re.findall(rf"\b{PAIR}/USDT\b", pairs_text):
            output.setdefault(pair, trading_date(at, f"https://www.binance.com/en/support/announcement/detail/{code}"))
    return output


def binance_dates(fetch):
    items = []
    for page in (1, 2, 3):
        items.extend(fetch(f"{BINANCE_CMS}/catalog/list/query?catalogId=48&pageNo={page}&pageSize=50")["data"]["articles"])
    output = {}
    eligible = [item for item in items if re.search(r"\b(?:Lists?|Listing|Spot Trading Pairs|Will Open Trading|HODLer Airdrops|Launchpool|Launchpad)\b", item.get("title", ""), re.I)
                and not re.search(r"\b(?:Futures|Margin|Options|Convert|Loan|Collateral|bStocks)\b", item.get("title", ""), re.I)]
    for item in eligible[:12]:
        code = str(item.get("code") or "")
        if not re.fullmatch(r"(?:[0-9a-f]{32}|\d{9,15})", code):
            continue
        article = fetch(f"{BINANCE_CMS}/detail/query?articleCode={code}")["data"]
        if not article or not article.get("body"):
            continue
        if str(article.get("code") or "") != code:
            raise ValueError("binance_listing_identity_mismatch")
        for pair, entry in parse_binance_listing({**article, "code": code}).items():
            output.setdefault(pair, entry)
    return output


def parse_coinbase_listing(incident):
    output = {}
    title = str(incident.get("name") or "")
    if not re.search(r"\bMarkets? Open\b", title, re.I) or not re.fullmatch(r"[a-z0-9]{12}", str(incident.get("id") or "")):
        return output
    updates = incident.get("incident_updates") or []
    pairs = set(re.findall(rf"\b({PAIR})-USD\b", title + " " + " ".join(item.get("body", "") for item in updates)))
    for base in pairs:
        starts = [at for item in updates
                  if re.search(rf"\b{base}-USD\b", item.get("body", ""))
                  and re.search(r"\b(?:will now enter|has (?:now )?entered|have (?:now )?entered|is (?:now )?in|are (?:now )?in) limit-only mode\b", item.get("body", ""), re.I)
                  and (at := iso_timestamp(item.get("display_at")))]
        # Limit-only already permits matching; post-only/auction announcements do not.
        if starts:
            output.setdefault(f"{base}/USD", trading_date(min(starts), f"https://status.exchange.coinbase.com/incidents/{incident['id']}"))
        else:
            confirmed = [at for item in updates if re.search(rf"\b{base}-USD\b", item.get("body", ""))
                         and re.search(r"\b(?:is|are) (?:now )?in full-trading mode\b", item.get("body", ""), re.I)
                         and (at := iso_timestamp(item.get("display_at")))]
            if confirmed:
                output[f"{base}/USD"] = {**trading_date(min(confirmed), f"https://status.exchange.coinbase.com/incidents/{incident['id']}"),
                                          "basis": "trading_confirmation"}
    return output


def coinbase_dates(fetch):
    output = {}
    for incident in fetch(COINBASE)["incidents"]:
        for pair, entry in parse_coinbase_listing(incident).items():
            output.setdefault(pair, entry)
    return output


def archived_global_dates():
    try:
        payload = json.loads(Path(__file__).with_name("spot-listing-history.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    output = {}
    now = datetime.now(timezone.utc).timestamp()
    for exchange, quote, pattern in (("binance", "USDT", r"https://www\.binance\.com/en/support/announcement/detail/(?:[0-9a-f]{32}|\d{9,15})"),
                                     ("coinbase", "USD", r"https://status\.exchange\.coinbase\.com/incidents/[a-z0-9]{12}")):
        output[exchange] = {}
        items = payload.get("items") if isinstance(payload, dict) else None
        entries = items.get(exchange) if isinstance(items, dict) else None
        for pair, entry in (entries if isinstance(entries, dict) else {}).items():
            if not re.fullmatch(rf"{PAIR}/{quote}", pair) or not isinstance(entry, dict) or not re.fullmatch(pattern, str(entry.get("url") or "")):
                continue
            at = entry.get("at")
            if isinstance(at, bool) or not isinstance(at, (int, float)) or not 0 < at <= now:
                continue
            if kst_date(at) != entry.get("date"):
                continue
            output[exchange][pair] = entry
    return output


def bitget_ends(fetch, now):
    payload = fetch(BITGET_SYMBOLS)
    if payload.get("code") != "00000" or not isinstance(payload.get("data"), list) or not payload["data"]:
        raise ValueError("invalid_bitget_symbol_schedule")
    return {f"{row['baseCoin']}/USDT": {"at": at, "url": BITGET_SYMBOLS}
            for row in payload["data"] if row.get("quoteCoin") == "USDT"
            and re.fullmatch(PAIR, str(row.get("baseCoin") or ""))
            and row.get("symbol") == row["baseCoin"] + "USDT"
            and row.get("status") == "online"
            and (at := ms_timestamp(row.get("offTime"))) and now < at < now + 90 * 86400}


def bitget_special_treatment(fetch, previous):
    old_version = str(previous.get("version") or "")
    payload = fetch(BITGET_LABELS + (old_version if re.fullmatch(r"[0-9A-Fa-f]{32}", old_version) else ""))
    data = payload.get("data") or {}
    version = str(data.get("md5Value") or "")
    if payload.get("code") != "00000" or not re.fullmatch(r"[0-9A-Fa-f]{32}", version):
        raise ValueError("invalid_bitget_spot_labels")
    if version == old_version and "items" not in data:
        return previous.get("items") or {}, version
    group = next((item.get("symbolDTOList") for item in data.get("items", []) if item.get("businessLine") == 1), None)
    if not group or not any(row.get("cd") == "BTCUSDT" and "nl" in row for row in group):
        raise ValueError("missing_bitget_spot_labels")
    # Bitget's spot page uses newLabelId (nl) == 3 for the official ST warning.
    return {f"{row['bs']}/USDT": True for row in group if row.get("nl") == 3 and row.get("ps") == "USDT"
            and row.get("st") == 2 and re.fullmatch(PAIR, str(row.get("bs") or ""))
            and row.get("cd") == row["bs"] + "USDT"}, version


def collect_listing_notices(fetch, fetch_html, previous, now, *, upbit_source=None):
    history_page = int((previous.get("bybit") or {}).get("historyPage") or 7)
    jobs = {
        "upbit": (UPBIT_LISTING_INTERVAL, lambda: upbit_dates(fetch, upbit_source, now)),
        "bithumb": (LISTING_INTERVAL, lambda: bithumb_dates(fetch, fetch_html)),
        "binance": (LISTING_INTERVAL, lambda: binance_dates(fetch)),
        "coinbase": (LISTING_INTERVAL, lambda: coinbase_dates(fetch)),
        "bybit": (LISTING_INTERVAL, lambda: bybit_records(fetch_html, "new_crypto", now, history_page)),
        "bybit_end": (RISK_INTERVAL, lambda: bybit_records(fetch_html, "delistings", now)),
        "bitget_end": (RISK_INTERVAL, lambda: bitget_ends(fetch, now)),
        "bitget_st": (RISK_INTERVAL, lambda: bitget_special_treatment(fetch, previous.get("bitget_st") or {})),
    }

    def refresh(name, interval, load):
        old = previous.get(name) or {}
        interval = min(interval, LISTING_RETRY_INTERVAL) if old.get("error") else interval
        if 0 <= now - (old.get("checkedAt") or 0) < interval:
            return name, old
        try:
            items = load()
            incomplete = name == "upbit" and getattr(items, "incomplete", False)
            if name == "bitget_st":
                flags, version = items
                return name, {"checkedAt": now, "confirmedAt": now, "items": flags, "version": version}
            if not name.endswith("_end"):
                archive = dict(old.get("items") or {})
                for pair, item in items.items():
                    saved = archive.get(pair) or {}
                    if item["date"] >= saved.get("date", "") or (name in {"binance", "coinbase"} and item.get("url") == saved.get("url")):
                        archive[pair] = item
                items = archive
            if name == "bybit":
                return name, {"checkedAt": now, "items": items, "historyPage": history_page + 3 if history_page < 25 else 7}
            return name, {"checkedAt": now, "items": items, **({"error": "partial_upbit_notices"} if incomplete else {})}
        except Exception as error:
            return name, {**old, "checkedAt": now, "items": old.get("items") or {}, "error": type(error).__name__}

    with ThreadPoolExecutor(max_workers=5) as pool:
        state = dict(pool.map(lambda job: refresh(job[0], *job[1]), jobs.items()))
    listings = {name: entry["items"] for name, entry in state.items() if "_" not in name}
    reviewed_upbit = {
        f"{symbol}/{quote}": trading_date(at, f"https://www.upbit.com/service_center/notice?id={notice}")
        for notice, at, symbols, quotes in UPBIT_REVIEWED_STARTS
        for symbol in symbols.split() for quote in quotes.split()
    }
    upbit_archive = archived_upbit_dates()
    for pair, entry in {**reviewed_upbit, **listings["upbit"]}.items():
        if entry["date"] >= upbit_archive.get(pair, {}).get("date", ""):
            upbit_archive[pair] = entry
    listings["upbit"] = upbit_archive
    bithumb_archive = archived_bithumb_dates()
    for pair, entry in listings.get("bithumb", {}).items():
        old = bithumb_archive.get(pair) or {}
        if entry["date"] >= old.get("date", "") or (entry.get("coinType") and entry.get("coinType") != old.get("coinType")):
            bithumb_archive[pair] = {**old, **entry} if entry["date"] == old.get("date") else entry
    listings["bithumb"] = bithumb_archive
    for exchange, archive in archived_global_dates().items():
        for pair, entry in listings.get(exchange, {}).items():
            verified = archive.get(pair, {})
            if entry.get("url") != verified.get("url") and entry["date"] >= verified.get("date", ""):
                archive[pair] = entry
        listings[exchange] = archive
    for exchange, seeds in REVIEWED_DATES.items():
        reviewed = {pair: {"date": day, "url": url} for day, url, pairs in seeds for pair in pairs}
        if exchange in {"binance", "coinbase"}:
            reviewed = {pair: {**entry, "basis": "source_day"} for pair, entry in reviewed.items()}
        listings[exchange] = {**reviewed, **listings.get(exchange, {})}
        if exchange == "bithumb":
            for pair, entry in reviewed.items():
                current = listings[exchange][pair]
                if entry["date"] == current["date"]:
                    listings[exchange][pair] = {**current, "url": entry["url"]}
    ends = {name[:-4]: {pair: item for pair, item in entry["items"].items() if item["at"] > now}
            for name, entry in state.items() if name.endswith("_end")}
    bitget_st = state["bitget_st"]
    special = {"bitget": {"pairs": list(bitget_st["items"]), "observedAt": bitget_st["confirmedAt"]}} if 0 <= now - bitget_st.get("confirmedAt", 0) < 3600 else {}
    return state, listings, ends, special
