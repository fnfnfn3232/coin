"""Exchange-specific transfer networks; no project-chain or cross-exchange guesses."""

import re
import time
from html.parser import HTMLParser

SOURCES = {
    "binance": "https://www.binance.com/bapi/capital/v1/public/capital/getNetworkCoinAll",
    "coinbase": "https://api.exchange.coinbase.com/currencies",
    "bitget": "https://api.bitget.com/api/v2/spot/public/coins",
    "gateio": "https://api.gateio.ws/api/v4/spot/currencies",
    "robinhood": "https://robinhood.com/us/en/support/articles/crypto-transfers/",
}
INTERVAL = 1800
MAX_AGE = 86400
SYMBOL = re.compile(r"[A-Z0-9._-]{1,40}")
LABELS = {
    "ETH": "Ethereum", "ERC20": "Ethereum (ERC20)", "BSC": "BNB Smart Chain",
    "BEP20": "BNB Smart Chain (BEP20)", "BTC": "Bitcoin", "TRX": "Tron",
    "TRC20": "Tron (TRC20)", "CHZ2": "Chiliz", "CAP20": "Chiliz (CAP20)",
    "SOL": "Solana", "ARBITRUMONE": "Arbitrum One", "ARBITRUM": "Arbitrum",
    "AVAXC": "Avalanche C-Chain", "AVAX_C": "Avalanche C-Chain",
}


def network_names(values):
    if not isinstance(values, list) or len(values) > 100:
        raise ValueError("invalid_network_list")
    result = []
    for value in values:
        if not isinstance(value, str):
            raise ValueError("invalid_network_name")
        name = value.strip()
        if not name or len(name) > 100 or any(ord(char) < 32 for char in name):
            raise ValueError("invalid_network_name")
        name = LABELS.get(name.upper(), name)
        if name not in result:
            result.append(name)
    return result


def parse_catalog(exchange, payload):
    if exchange == "binance":
        rows = payload.get("data") if payload.get("code") == "000000" else None
    elif exchange == "bitget":
        rows = payload.get("data") if payload.get("code") == "00000" else None
    else:
        rows = payload
    if not isinstance(rows, list) or not rows or len(rows) > 15000:
        raise ValueError("invalid_network_catalog")
    assets = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("invalid_network_asset")
        symbol = row.get("coin") if exchange in {"binance", "bitget"} else row.get("id" if exchange == "coinbase" else "currency")
        if not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol):
            continue
        if row.get("delisted") is True:
            continue
        key = {"binance": "networkList", "coinbase": "supported_networks", "bitget": "chains", "gateio": "chains"}[exchange]
        networks = row.get(key)
        if not isinstance(networks, list):
            continue
        if exchange == "binance":
            names = [net.get("name") or net.get("network") for net in networks
                     if isinstance(net, dict) and not (net.get("depositHideEnable") is True and net.get("withdrawHideEnable") is True)]
        elif exchange == "coinbase":
            names = [net.get("name") or net.get("id") for net in networks if isinstance(net, dict)]
        else:
            names = [net.get("chain" if exchange == "bitget" else "name") for net in networks if isinstance(net, dict)]
        names = network_names(names)
        if symbol in assets and assets[symbol] != names:
            raise ValueError("conflicting_network_asset")
        assets[symbol] = names
    if not assets:
        raise ValueError("empty_network_catalog")
    return assets


class RobinhoodNetworksParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.heading = None
        self.heading_text = []
        self.active = False
        self.depth = 0
        self.text = []
        self.items = []

    def handle_starttag(self, tag, attrs):
        if tag == "h2":
            self.heading, self.heading_text = tag, []
            self.active = False
        if self.active and tag == "li":
            if not self.depth:
                self.text = []
            self.depth += 1

    def handle_data(self, value):
        if self.heading:
            self.heading_text.append(value)
        if self.depth:
            self.text.append(value)

    def handle_endtag(self, tag):
        if tag == self.heading:
            self.active = " ".join(self.heading_text).strip().lower() == "supported address formats for crypto transfers"
            self.heading = None
        if tag == "li" and self.depth:
            self.depth -= 1
            if not self.depth:
                self.items.append(" ".join(" ".join(self.text).split()))


def parse_robinhood(html):
    parser = RobinhoodNetworksParser()
    parser.feed(html)
    assets = {}
    native = {
        "ALGO": "Algorand", "AVAX": "Avalanche C-Chain", "BTC": "Bitcoin",
        "BCH": "Bitcoin Cash", "CC": "Canton", "ADA": "Cardano", "ATOM": "Cosmos",
        "DOGE": "Dogecoin", "ETC": "Ethereum Classic", "FLR": "Flare", "GRAM": "Gram",
        "HBAR": "Hedera", "HYPE": "HyperEVM", "LTC": "Litecoin", "MEGA": "MegaETH",
        "NEAR": "NEAR Protocol", "OP": "Optimism", "XPL": "Plasma", "DOT": "Polkadot",
        "SEI": "Sei EVM", "XLM": "Stellar", "SUI": "Sui", "XTZ": "Tezos",
        "XRP": "XRP Ledger", "ZEC": "Zcash",
    }
    for item in parser.items:
        prefix, separator, detail = item.partition(":")
        if not separator:
            continue
        prefix, detail = prefix.strip(), detail.strip()
        symbols = re.findall(r"\(([A-Z0-9.]{1,30})\)", prefix)
        if prefix == "Robinhood Chain":
            symbols = re.findall(r"\(([A-Z0-9.]{1,30})\)", detail.split("are currently")[0])
            names = ["Robinhood Chain"]
        elif "Base network" in detail:
            names = ["Base"]
        elif "native Arbitrum chain" in detail:
            names = ["Arbitrum"]
        elif "Binance Smart Chain" in detail:
            names = ["BNB Smart Chain"]
        elif detail.startswith("We currently support withdrawals to Ethereum"):
            names = ["Ethereum"]
        elif detail.startswith("We currently support Solana addresses"):
            names = ["Solana"]
        elif symbols in (["USDG"], ["USDC"]):
            names = [name for name in ["Arbitrum", "Base", "Ethereum", "Optimism", "Polygon", "Robinhood Chain", "Solana"]
                     if re.search(r"\b" + re.escape(name) + r"\b", detail)]
        elif len(symbols) == 1 and symbols[0] in native:
            names = [native[symbols[0]]]
        else:
            continue
        for symbol in symbols:
            assets[symbol] = network_names([*assets.get(symbol, []), *names])
    if len(assets) < 30:
        raise ValueError("robinhood_network_catalog_incomplete")
    return assets


def row_identity(row):
    return "|".join(str(row.get(key) or "") for key in ("pair", "englishName", "coinType", "spotListingDate"))


def collect_market_wallet_networks(boards, previous, fetch_json, fetch_html, *, now=None,
                                   upbit=None, bithumb=None):
    now = int(time.time()) if now is None else int(now)
    previous = previous if isinstance(previous, dict) else {}
    result = {}
    for exchange, rows in boards.items():
        if not rows:
            continue
        if exchange == "upbit":
            result[exchange] = {"source": (upbit or {}).get("sourceUrl", ""), "checkedAt": (upbit or {}).get("checkedAt", 0),
                "stale": bool((upbit or {}).get("stale")), "assets": {
                    row["symbol"]: {"identity": row_identity(row), "names": network_names([
                        item["name"] for item in (upbit or {}).get("assets", {}).get(row["symbol"], [])])}
                    for row in rows if row.get("symbol") in (upbit or {}).get("assets", {})}}
            continue
        if exchange == "bithumb":
            assets = {}
            for row in rows:
                info = (bithumb or {}).get("assets", {}).get(row.get("symbol")) or {}
                at = info.get("networksCheckedAt")
                if info.get("coinType") != row.get("coinType") or not isinstance(at, (int, float)) or not 0 < at <= now + 60 or now - at > MAX_AGE:
                    continue
                names = network_names([item["name"] for item in info.get("networks", [])])
                assets[row["symbol"]] = {"identity": row_identity(row), "names": names, "checkedAt": at, "stale": bool(info.get("networksError"))}
            result[exchange] = {"source": "https://www.bithumb.com/react/info/fee/deposit", "checkedAt": now, "assets": assets}
            continue
        if exchange not in SOURCES:
            result[exchange] = {"checkedAt": 0, "assets": {}, "error": "official_catalog_unavailable"}
            continue
        old = previous.get(exchange)
        old = old if isinstance(old, dict) else {}
        at = old.get("checkedAt", 0)
        valid_old = old.get("source") == SOURCES[exchange] and isinstance(at, int) and 0 < at <= now + 60 and now - at <= MAX_AGE and isinstance(old.get("assets"), dict)
        assets = {row["symbol"]: item for row in rows
                  if valid_old and isinstance(item := old.get("assets", {}).get(row.get("symbol")), dict)
                  and item.get("identity") == row_identity(row)}
        next_at = old.get("nextCheckAt")
        if valid_old and isinstance(next_at, (int, float)) and 0 < next_at - now <= INTERVAL:
            result[exchange] = {**old, "assets": assets}
            continue
        try:
            catalog = parse_robinhood(fetch_html(SOURCES[exchange])) if exchange == "robinhood" else parse_catalog(exchange, fetch_json(SOURCES[exchange]))
            names = {row["symbol"]: {"identity": row_identity(row), "names": catalog[row["symbol"]]} for row in rows if row.get("symbol") in catalog}
            if len(assets) >= 20 and len(names) < len(assets) * 0.7:
                raise ValueError("network_catalog_count_drop")
            result[exchange] = {"source": SOURCES[exchange], "checkedAt": now, "nextCheckAt": now + INTERVAL, "assets": names}
        except Exception:
            result[exchange] = {"source": SOURCES[exchange], "checkedAt": at if valid_old else 0,
                "nextCheckAt": now + 300, "assets": assets, "stale": True, "error": "network_catalog_unavailable"}
    return result
