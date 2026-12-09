"""Pair-specific trading starts stated in official Upbit notices."""

import json
import re
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path

KST = timezone(timedelta(hours=9))
QUOTES = ("KRW", "BTC", "USDT")
SYMBOL = r"[A-Z0-9]{1,30}"


class ListingTables(HTMLParser):
    def __init__(self, body):
        super().__init__(convert_charrefs=True)
        self.tables, self.rows, self.row, self.cell = [], None, None, None
        self.feed(body if "<table" in body.lower() else "<table>" + body + "</table>")

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.rows = []
        elif tag == "tr" and self.rows is not None:
            self.row = []
        elif tag in ("th", "td") and self.row is not None:
            values = dict(attrs)
            self.cell = []
            self.spans = [max(1, min(40, int(values.get(key) or 1))) if str(values.get(key) or "1").isdigit() else 1
                          for key in ("rowspan", "colspan")]
        elif tag == "br" and self.cell is not None:
            self.cell.append(" ")

    def handle_data(self, value):
        if self.cell is not None:
            self.cell.append(value)

    def handle_endtag(self, tag):
        if tag in ("th", "td") and self.cell is not None:
            self.row.append((" ".join("".join(self.cell).split()), *self.spans))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None
        elif tag == "table" and self.rows is not None:
            self.tables.append(self.rows)
            self.rows = None


def expanded_rows(rows):
    pending = {}
    for cells in rows:
        values = {column: value for column, (value, _) in pending.items()}
        pending = {column: (value, left - 1) for column, (value, left) in pending.items() if left > 1}
        column = 0
        for text, rowspan, colspan in cells:
            while column in values:
                column += 1
            for offset in range(colspan):
                values[column + offset] = text
                if rowspan > 1:
                    pending[column + offset] = (text, rowspan - 1)
            column += colspan
        yield [values.get(index, "") for index in range(max(values, default=-1) + 1)]


def start_time(text, published):
    text = re.sub(r"\([^)]*\)|예정|KST|한국시간", "", text).strip()
    text = re.sub(r"\s+", " ", text)
    # A same-day time window confirms the day, not an exact opening timestamp.
    window = re.fullmatch(r"(.+?일)\s*\d{1,2}시\s*~\s*\d{1,2}시", text)
    if window:
        text = window[1]
    text = re.sub(r"(\d\d:\d\d):00$", r"\1", text)
    iso = re.fullmatch(r"(20\d{2})[-./](\d{1,2})[-./](\d{1,2})\.?\s*(?:(오전|오후)?\s*(\d{1,2})(?::|시)\s*(\d{1,2})?(?:분)?(?:\s*부터)?)?", text)
    korean = re.fullmatch(r"(?:(20\d{2})년\s*)?(\d{1,2})월\s*(\d{1,2})일\s*(?:(오전|오후)?\s*(\d{1,2})(?::|시)\s*(\d{1,2})?(?:분)?(?:\s*부터)?)?", text)
    match = iso or korean
    if not match:
        return None
    year, month, day, period, hour, minute = match.groups()
    month, day = int(month), int(day)
    year = int(year) if year else published.year + (published.month == 12 and month == 1) - (published.month == 1 and month == 12)
    hours = int(hour or 0)
    if period:
        if not 1 <= hours <= 12:
            return None
        hours = hours % 12 + (12 if period == "오후" else 0)
    try:
        value = datetime(year, month, day, hours, int(minute or 0), tzinfo=KST)
    except ValueError:
        return None
    if not published - timedelta(days=1) <= value <= published + timedelta(days=31):
        return None
    return {"date": value.date().isoformat(), **({"at": int(value.timestamp())} if hour else {})}


def title_pairs(title):
    quotes = set(re.findall(r"\b(KRW|BTC|USDT)\b(?=[^()\n]{0,25}마켓)", title))
    if re.search(r"원화\s*마켓", title):
        quotes.add("KRW")
    pairs = {f"{base}/{quote}" for base, quote in re.findall(rf"\b({SYMBOL})/(KRW|BTC|USDT)\b", title)}
    bases = set(re.findall(rf"\b({SYMBOL})\s*\(", title)) - set(QUOTES)
    for group in re.findall(r"\(([^()]+)\)", title):
        for part in group.split(","):
            match = re.search(rf"(?:^|\s)({SYMBOL})$", part.strip())
            if match and match[1] not in QUOTES:
                bases.add(match[1])
    return pairs | {f"{base}/{quote}" for base in bases for quote in quotes}


def parse_upbit_listing(body, published, url, title=""):
    published = published.replace(tzinfo=KST) if published.tzinfo is None else published.astimezone(KST)
    result, declared = {}, set()
    tables = ListingTables(body).tables
    title_bases = {pair.split('/')[0] for pair in title_pairs(title)}
    title_names = {name.strip(): base for name, base in re.findall(rf"([^(),]+)\(({SYMBOL})\)", title)}
    for table in tables:
        columns = None
        for row in expanded_rows(table):
            normalized = [re.sub(r"\s+", "", cell) for cell in row]
            times = [index for index, cell in enumerate(normalized) if re.match(r"^(?:(?:KRW|BTC|USDT)마켓)?(?:거래지원|거래)(?:개시|시작|오픈)", cell)]
            if times and "마켓" in normalized:
                columns = (0, normalized.index("마켓"), [(index, next(iter(re.findall(r"^(KRW|BTC|USDT)마켓", normalized[index])), None)) for index in times])
                continue
            indices = columns or ((0, 1, [(len(row) - 1, None)]) if len(row) in (4, 5) else None)
            if not indices or max(indices[0], indices[1], *(index for index, _ in indices[2])) >= len(row):
                continue
            asset, markets = row[indices[0]], row[indices[1]]
            bases = set(re.findall(rf"\(({SYMBOL})\)", asset)) | set(re.findall(rf"\b({SYMBOL})\s*\(", asset))
            if re.fullmatch(SYMBOL, asset):
                bases.add(asset)
            if re.fullmatch(rf"{SYMBOL}(?:,\s*{SYMBOL})+", asset):
                bases.update(re.split(r",\s*", asset))
            if not bases and asset.split('(')[0].strip() in title_names:
                bases.add(title_names[asset.split('(')[0].strip()])
            if not bases and len(title_bases) == 1:
                bases = title_bases
            quotes = [quote for quote in re.split(r"[,\s]+", markets.strip()) if quote]
            if not bases or not quotes or any(quote not in QUOTES for quote in quotes):
                continue
            pairs = {f"{base}/{quote}" for base in bases for quote in quotes}
            declared.update(pairs)
            for index, specific_quote in indices[2]:
                value = start_time(row[index], published)
                if value:
                    for pair in pairs:
                        if specific_quote is None or pair.endswith('/' + specific_quote):
                            result[pair] = {**value, "url": url}
    # Some notices split market-specific times into a second two-column table.
    for table in tables:
        rows = list(expanded_rows(table))
        if not rows or [re.sub(r"\s+", "", cell) for cell in rows[0]] != ["마켓", "거래지원개시시점"]:
            continue
        for row in rows[1:]:
            if len(row) != 2:
                continue
            quote = re.fullmatch(r"(KRW|BTC|USDT)\s*마켓", row[0])
            if quote and (value := start_time(row[1], published)):
                for pair in declared:
                    if pair.endswith('/' + quote[1]):
                        result[pair] = {**value, "url": url}
    # Old notices use a market declaration plus a separate trading-start sentence.
    lines = [re.sub(r"^[\s>*#\-]+", "", line).strip("*~ ") for line in body.splitlines()]
    legacy = set()
    for line in lines:
        if re.match(r"거래\s*가능\s*마켓\s*[:：]", line):
            legacy.update(f"{base}/{quote}" for base, quote in re.findall(rf"\b({SYMBOL})/(KRW|BTC|USDT)\b", line))
        match = re.fullmatch(r"(KRW|BTC|USDT|원화)\s*마켓\s*[:：]\s*([A-Z0-9,\s]+)", line)
        if match:
            legacy.update(f"{base}/{'KRW' if match[1] == '원화' else match[1]}" for base in re.split(r"[,\s]+", match[2])
                          if re.fullmatch(SYMBOL, base) and re.search(r"[A-Z]", base) and base not in QUOTES
                          and (not title_bases or base in title_bases))
    early_markets = re.search(r"\[상장\s*(?:예정\s*)?마켓\](.*?)(?=\n\s*\[[^\]]+\]|\Z)", body, re.S)
    if early_markets:
        legacy.update(f"{base}/{quote}" for base, quote in re.findall(rf"\b({SYMBOL})/(KRW|BTC|USDT)\b", early_markets[1]))
    if not declared:
        declared = legacy or title_pairs(title)
    if not declared:
        section = re.search(r"\[(?:추가|신규)\s*(?:코인|디지털 자산)\](.*?)(?=\n\s*\[[^\]]+\]|\Z)", body, re.S)
        if section:
            bases = set()
            for line in section[1].splitlines():
                line = line.strip(' >*~\r')
                if len(line) > 160:
                    continue
                for match in re.finditer(rf"(?:^|,\s*)({SYMBOL})\s*\([^()]+\)|^[A-Za-z][A-Za-z ]*\([^()]*\b({SYMBOL})\)", line):
                    bases.add(match[1] or match[2])
            quotes = {quote for quote in QUOTES if re.search(rf"\b{quote}\b[^()\n]{{0,20}}마켓", title)}
            if re.search(r"원화\s*마켓", title):
                quotes.add('KRW')
            declared = {f"{base}/{quote}" for base in bases for quote in quotes}
    if not declared:
        return result
    starts = []
    early_start = re.search(r"\[상장 예정 시간\]\s*(\d{1,2})\.(\d{1,2})([^\n]+)", body)
    if early_start:
        if value := start_time(f"{published.year}-{early_start[1]}-{early_start[2]} {early_start[3]}", published):
            starts.append(value)
    named_starts = {}
    in_start_section = False
    for line in lines:
        if re.search(r"^\d+\)\s*거래지원 개시 시점$", line):
            in_start_section = True
            continue
        if in_start_section and re.match(r"\d+\)", line):
            in_start_section = False
        specific = re.search(rf"\b({SYMBOL})\((KRW|BTC|USDT|[,\s])+(?:마켓)\)\s*[:：]\s*(.+)", line) if in_start_section else None
        if specific:
            base = specific[1]
            quotes = re.findall(r"KRW|BTC|USDT", specific[0].split(')')[0])
            if value := start_time(specific[3], published):
                for quote in quotes:
                    named_starts.setdefault(f"{base}/{quote}", value)
        if re.search(r"기존|매수|입금|출금", line):
            continue
        match = re.search(r"(?:거래\s*지원\s*(?:개시|시작)\s*(?:시점|일시|시간)|거래\s*(?:개시|오픈)\s*(?:시점|일시|시간))\s*[:：]\s*(.+)", line)
        if match and (value := start_time(match[1], published)):
            named = re.search(rf"\b({SYMBOL})\s*$", line[:match.start()])
            if named:
                for pair in declared:
                    if pair.split('/')[0] == named[1]:
                        named_starts.setdefault(pair, value)
            else:
                starts.append(value)
    for pair, value in named_starts.items():
        result[pair] = {**value, "url": url}
    if starts and (len({pair.split('/')[0] for pair in declared}) == 1 or len({tuple(value.items()) for value in starts}) == 1):
        for pair in declared - result.keys():
            result[pair] = {**starts[0], "url": url}
    if not starts:
        for line in lines:
            opening_day = re.search(r"(\d{1,2}월\s*\d{1,2}일).{0,150}업비트.{0,150}(?:마켓(?:이|을)|마켓에).{0,15}(?:오픈|상장)", line)
            if opening_day and (value := start_time(opening_day[1], published)):
                for pair in declared - result.keys():
                    result[pair] = {**value, "url": url}
                break
            dated_addition = re.search(r"(\d{1,2}월\s*\d{1,2}일)\s*부로.{0,100}업비트.{0,30}마켓에\s*추가", line)
            if dated_addition and (value := start_time(dated_addition[1], published)):
                for pair in declared - result.keys():
                    result[pair] = {**value, "url": url}
                break
            if re.search(r"(?:금일|오늘).{0,100}(?:추가|상장|오픈)", line):
                for pair in declared - result.keys():
                    result[pair] = {"date": published.date().isoformat(), "url": url}
                break
            match = re.search(r"(20\d{2}-\d{1,2}-\d{1,2}).{0,30}(?:원화|KRW|BTC|USDT)\s*마켓.{0,20}(?:오픈|추가|상장)", line)
            if match and (value := start_time(match[1], published)):
                for pair in declared - result.keys():
                    result[pair] = {**value, "url": url}
                break
    # Keep publication-only evidence distinct from a confirmed trading-start day.
    if not result and not re.search(r"개시\s*시점|추후|예정|내일", body):
        if any(re.search(r"(?:업비트.{0,100}마켓에.{0,90}추가됩니다|업비트.{0,100}마켓에\s*상장합니다|업비트.{0,100}마켓.{0,30}오픈\s*되었습니다)", line) for line in lines):
            result = {pair: {"date": published.date().isoformat(), "url": url, "basis": "announcement"} for pair in declared}
    if not result and early_markets:
        intro = body[:early_markets.start()]
        if re.search(r"마켓.{0,150}오픈\s*되었습니다|마켓.{0,150}오픈 소식을 전해", intro):
            result = {pair: {"date": published.date().isoformat(), "url": url, "basis": "announcement"} for pair in declared}
    if not result and re.search(r"신규\s*상장", title) and not re.search(r"예정|예고", title):
        if any(re.search(r"업비트.{0,40}마켓\s*오픈", line) and not re.search(r"예정|예고|내일", line) for line in lines[:12]):
            result = {pair: {"date": published.date().isoformat(), "url": url, "basis": "announcement"} for pair in declared}
    if not result and re.search(r"마켓.*(?:오픈|상장).*이벤트", title) and not re.search(r"주년", title):
        if any(re.search(r"업비트.{0,100}마켓.{0,10}(?:오픈합니다|추가되었습니다|오픈되었습니다)", line)
               and not re.search(r"예정|예고|내일", line) for line in lines):
            result = {pair: {"date": published.date().isoformat(), "url": url, "basis": "announcement"} for pair in declared}
    if not result and re.search(r"마켓.*오픈\s*기념.*이벤트", title) and not re.search(r"주년", title):
        result = {pair: {"date": published.date().isoformat(), "url": url, "basis": "announcement"} for pair in declared}
    if not result and re.search(r"마켓", title):
        if any(re.search(r"(?:원화|KRW|BTC|USDT)\s*마켓\s*거래\s*지원(?:을)?\s*개시합니다", line) for line in lines):
            result = {pair: {"date": published.date().isoformat(), "url": url, "basis": "announcement"} for pair in declared}
        elif any(re.search(r"업비트.{0,30}마켓에.{0,90}추가됩니다", line) and not re.search(r"예정|내일", line) for line in lines):
            result = {pair: {"date": published.date().isoformat(), "url": url, "basis": "announcement"} for pair in declared}
    # Updates are newest first; never substitute a deposit or buy-order start.
    targets, revised = set(), set()
    for line in lines:
        header = re.match(rf"^([A-Z0-9,\s]+)\s*거래\s*지원\s*개시", line)
        if header:
            targets = set(re.findall(SYMBOL, header[1])) - set(QUOTES)
        change = re.search(r"변경된\s*거래\s*지원\s*개시\s*시점\s*[:：]\s*(.+)", line)
        if change and targets and (value := start_time(change[1], published)):
            for pair in result.keys() - revised:
                if pair.split('/')[0] in targets:
                    result[pair] = {**result[pair], **value, "url": url}
                    revised.add(pair)
    return result


def archived_upbit_dates():
    try:
        payload = json.loads(Path(__file__).with_name("upbit-listing-history.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(payload, dict) or payload.get("version") != 1 or payload.get("source") != "upbit_official_notices" or not isinstance(payload.get("items"), dict):
        return {}
    output = {}
    for pair, entry in (payload.get("items") or {}).items():
        if not re.fullmatch(rf"{SYMBOL}/(?:KRW|BTC|USDT)", pair) or not isinstance(entry, dict):
            continue
        try:
            day = datetime.strptime(entry.get("date", ""), "%Y-%m-%d").date().isoformat()
        except (ValueError, TypeError):
            continue
        if not re.fullmatch(r"https://www\.upbit\.com/service_center/notice\?id=\d+", str(entry.get("url", ""))):
            continue
        if entry.get("originSymbol") is not None:
            links = entry.get("migrationUrls")
            if (not re.fullmatch(SYMBOL, str(entry["originSymbol"])) or not isinstance(links, list) or not 1 <= len(links) <= 4
                    or any(not re.fullmatch(r"https://www\.upbit\.com/service_center/notice\?id=\d+", str(url)) for url in links)):
                continue
        try:
            if entry.get("at") is not None and datetime.fromtimestamp(entry["at"], KST).date().isoformat() != day:
                continue
        except (ValueError, TypeError, OverflowError, OSError):
            continue
        output[pair] = entry
    return output
