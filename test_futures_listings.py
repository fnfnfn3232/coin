import copy
import unittest
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlsplit

from futures_listings import EXCHANGES, MAX_AGE, active_contracts, collect_listings, fetch_contracts, fallback_contracts, cmc_contracts, underlying


NOW = 1_800_000_000


def catalog(exchange, base="BTC", **changes):
    row = {
        "binance": {"baseAsset": base, "status": "TRADING", "contractType": "PERPETUAL", "underlyingType": "COIN"},
        "bybit": {"baseCoin": base, "status": "Trading", "contractType": "LinearPerpetual"},
        "okx": {"instFamily": base + "-USDT", "state": "live", "instType": "SWAP"},
        "coinbase": {"base_currency": base, "base_currency_uuid": "btc-uuid", "kind": "future", "is_active": True,
                     "state": "open", "underlying_type": "crypto"},
        "bitget": {"baseCoin": base, "symbolStatus": "normal", "symbolType": "perpetual", "isRwa": "NO"},
        "gateio": {"name": base + "_USDT", "status": "trading", "in_delisting": False},
    }[exchange]
    row.update(changes)
    return {"binance": {"symbols": [row]}, "bybit": {"retCode": 0, "result": {"list": [row]}},
            "okx": {"code": "0", "data": [row]}, "coinbase": {"result": [row]},
            "bitget": {"code": "00000", "data": [row]}, "gateio": [row]}[exchange]


def fetch(url):
    host = urlsplit(url).hostname
    if url.endswith("/v2/currencies/crypto"):
        return {"data": [{"asset_id": "btc-uuid", "name": "Bitcoin", "type": "crypto"}]}
    exchange = "binance" if "binance" in host else "gateio" if "gateio" in host else next(e for e in EXCHANGES if e in host)
    return catalog(exchange)


class FuturesListingTests(unittest.TestCase):
    def test_only_active_crypto_contracts_from_all_six(self):
        blocked = {"binance": {"status": "SETTLING"}, "bybit": {"status": "PreLaunch"},
                   "okx": {"state": "preopen"}, "coinbase": {"state": "closed"},
                   "bitget": {"symbolStatus": "off"}, "gateio": {"status": "delisted"}}
        launch_field = dict(zip(EXCHANGES, ["onboardDate", "launchTime", "listTime", "creation_timestamp", "launchTime", "launch_time"]))
        for exchange in EXCHANGES:
            with self.subTest(exchange=exchange):
                self.assertEqual(active_contracts(exchange, catalog(exchange), NOW), {"BTC"})
                self.assertEqual(active_contracts(exchange, catalog(exchange, **blocked[exchange]), NOW), set())
                at = NOW + 60
                self.assertEqual(active_contracts(exchange, catalog(exchange, **{launch_field[exchange]: at * (1 if exchange == "gateio" else 1000)}), NOW), set())
        for exchange, changes in [("binance", {"underlyingType": "INDEX"}), ("bybit", {"isPreListing": True}),
                                  ("bybit", {"symbolType": "xstocks"}), ("okx", {"instType": "OPTION"}),
                                  ("okx", {"instCategory": "3"}), ("okx", {"instCategory": "4"}),
                                  ("coinbase", {"underlying_type": "index"}), ("bitget", {"isRwa": "YES"}),
                                  ("gateio", {"contract_type": "stocks"}), ("gateio", {"in_delisting": True})]:
            self.assertEqual(active_contracts(exchange, catalog(exchange, **changes), NOW), set())

    def test_delivery_and_inverse_contracts_count_without_duplicate_marks(self):
        for exchange, changes in [("binance", {"contractType": "CURRENT_QUARTER"}),
                                  ("bybit", {"contractType": "InverseFutures"}),
                                  ("okx", {"instType": "FUTURES"}), ("bitget", {"symbolType": "delivery"})]:
            self.assertEqual(active_contracts(exchange, catalog(exchange, **changes), NOW), {"BTC"})
        self.assertEqual(fetch_contracts(fetch, "binance", NOW), {"BTC"})

    def test_bybit_pagination_and_both_categories(self):
        calls = []
        def paged(url):
            query = parse_qs(urlsplit(url).query)
            calls.append(query)
            value = catalog("bybit", "ETH" if "cursor" in query else "BTC")
            if query["category"] == ["linear"] and "cursor" not in query:
                value["result"]["nextPageCursor"] = "next"
            return value
        self.assertEqual(fetch_contracts(paged, "bybit", NOW), {"BTC", "ETH"})
        self.assertEqual(len(calls), 3)
        self.assertTrue(any(c["category"] == ["inverse"] for c in calls))
        def loop(url):
            value = catalog("bybit")
            value["result"]["nextPageCursor"] = "loop"
            return value
        with self.assertRaisesRegex(ValueError, "pagination_loop"):
            fetch_contracts(loop, "bybit", NOW)

    def test_multiplier_is_removed_only_with_known_underlying(self):
        for base in ["1000PEPE", "10000PEPE", "1000000PEPE"]:
            self.assertEqual(underlying(base, {"PEPE"}), "PEPE")
        self.assertEqual(underlying("1000SATS", {"1000SATS", "SATS"}), "1000SATS")
        self.assertEqual(underlying("1000UNKNOWN", {"BTC"}), "1000UNKNOWN")

    def test_collect_reuses_bulk_catalog_and_does_not_mutate_input(self):
        boards = {"upbit": [{"symbol": "BTC", "englishName": "Bitcoin"}]}
        original = copy.deepcopy(boards)
        result = collect_listings(fetch, boards, None, NOW)
        for exchange in EXCHANGES:
            self.assertEqual(result[exchange]["assets"], {"BTC": ["Bitcoin"]})
            self.assertEqual(result[exchange]["observedAt"], NOW)
        self.assertEqual(boards, original)
        def forbidden(url):
            raise AssertionError("fresh catalogs should not fetch")
        self.assertEqual(collect_listings(forbidden, boards, result, NOW + 50), result)

    def test_official_empty_minor_market_is_valid_but_complete_empty_is_not(self):
        def empty_coin_margin(url):
            if "COIN-FUTURES" in url:
                return {"code": "00000", "data": []}
            return fetch(url)
        self.assertEqual(fetch_contracts(empty_coin_margin, "bitget", NOW), {"BTC"})
        for value in [{}, {"code": "error", "data": []}, {"code": "0", "data": "broken"}]:
            with self.assertRaises(ValueError):
                active_contracts("okx", value, NOW)

    def test_failure_keeps_clock_but_expires_instead_of_publishing_false_badges(self):
        previous = collect_listings(fetch, {"upbit": [{"symbol": "BTC", "englishName": "Bitcoin"}]}, None, NOW)
        def broken(url):
            raise ValueError("upstream unavailable")
        recent = collect_listings(broken, {}, previous, NOW + 700)
        self.assertEqual(recent["bybit"]["observedAt"], NOW)
        self.assertTrue(recent["bybit"]["error"])
        old = collect_listings(broken, {}, previous, NOW + MAX_AGE + 1)
        self.assertEqual(old["bybit"]["assets"], {})
        self.assertEqual(old["bybit"]["observedAt"], 0)

    def test_ambiguous_symbols_and_exchange_specific_names(self):
        boards = {"upbit": [{"symbol": "AI", "englishName": "Gensyn"}],
                  "bybit": [{"symbol": "AI", "englishName": "Sleepless AI"}]}
        def ai(url):
            if url.endswith("/v2/currencies/crypto"):
                return {"data": [{"asset_id": "btc-uuid", "name": "Sleepless AI", "type": "crypto"}]}
            payload = fetch(url)
            host = urlsplit(url).hostname
            exchange = "binance" if "binance" in host else "gateio" if "gateio" in host else next(e for e in EXCHANGES if e in host)
            return catalog(exchange, "AI")
        result = collect_listings(ai, boards, None, NOW)
        self.assertEqual(result["bybit"]["assets"], {"AI": ["Sleepless AI"]})
        self.assertEqual(result["coinbase"]["assets"], {"AI": ["Sleepless AI"]})
        self.assertEqual(result["okx"]["assets"], {})
        self.assertEqual(result["binance"]["assets"], {})

    def test_identical_names_with_different_verified_asset_ids_are_not_merged(self):
        boards = {"upbit": [{"symbol": "BTC", "englishName": "Bitcoin", "coingeckoId": "bitcoin", "marketIdentityVerified": True}],
                  "binance": [{"symbol": "BTC", "englishName": "Bitcoin", "coingeckoId": "unrelated-bitcoin", "marketIdentityVerified": True}]}
        result = collect_listings(fetch, boards, None, NOW)
        self.assertEqual(result["binance"]["assetIds"], {"BTC": ["unrelated-bitcoin"]})
        self.assertEqual(result["bybit"]["assets"], {})

    def test_cmc_fallback_uses_all_pages_and_matching_recent_exchange_markets(self):
        at = datetime.fromtimestamp(NOW - 60, timezone.utc).isoformat()
        row = {"exchangeId": 521, "category": "perpetual", "baseSymbol": "BTC", "baseCurrencyName": "Bitcoin",
               "baseCurrencyId": 1, "lastUpdated": at, "marketUrl": "https://www.bybit.com/trade/usdt/BTCUSDT"}
        calls = []
        def pages(url):
            calls.append(url)
            if "start=1001" in url:
                return {"data": {"numMarketPairs": 1001, "marketPairs": [{**row, "baseSymbol": "ETH", "baseCurrencyName": "Ethereum"}]}}
            return {"data": {"numMarketPairs": 1001, "marketPairs": [row] * 999 + [{**row, "baseSymbol": "BAD", "exchangeId": 270}]}}
        bases, names, clock = cmc_contracts(pages, "bybit", NOW)
        self.assertEqual(bases, {"BTC", "ETH"})
        self.assertEqual(names["BTC"], {"Bitcoin"})
        self.assertEqual(clock, NOW - 60)
        self.assertEqual(len(calls), 2)
        for invalid in [{**row, "category": "spot"}, {**row, "lastUpdated": "2020-01-01T00:00:00Z"},
                        {**row, "marketUrl": "https://other.example/"}]:
            with self.assertRaises(ValueError):
                cmc_contracts(lambda url: {"data": {"numMarketPairs": 1, "marketPairs": [invalid]}}, "bybit", NOW)

    def test_okx_crypto_policy_migration_does_not_retain_stock_contracts(self):
        old = {"version": 1, "source": "official", "checkedAt": NOW - 700, "observedAt": NOW - 700,
               "bases": [f"STOCK{i}" for i in range(100)], "assets": {"STOCK": ["Stock"]}, "assetIds": {}}
        boards = {"upbit": [{"symbol": "BTC", "englishName": "Bitcoin"}]}
        result = collect_listings(fetch, boards, {"okx": old}, NOW)
        self.assertEqual(result["okx"]["assets"], {"BTC": ["Bitcoin"]})
        self.assertTrue(result["okx"]["cryptoOnly"])
        result = collect_listings(fetch, boards, {"okx": {**old, "cryptoOnly": True}}, NOW)
        self.assertIn("incomplete_futures_catalog", result["okx"]["error"], 'same-policy suspicious drops remain protected')

    def test_blocked_official_sources_use_only_recent_unexpired_crypto_fallback(self):
        row = {"base": "BTC", "coin_id": "bitcoin", "contract_type": "perpetual", "last_traded": NOW - 30,
               "expired_at": None, "trade_url": "https://www.bybit.com/trade/usdt/BTCUSDT"}
        invalid = [{**row, **changes, "base": "BAD"} for changes in [
            {"last_traded": NOW - 901}, {"last_traded": NOW + 61}, {"expired_at": NOW - 1},
            {"contract_type": "option"}, {"rwa_id": "stock"}, {"trade_url": "https://other.example/"}]]
        def blocked(url):
            if "coingecko" in url:
                return {"tickers": [row, *invalid]}
            raise ValueError("403")
        bases, ids, at = fallback_contracts(blocked, "bybit", NOW)
        self.assertEqual((bases, ids, at), ({"BTC"}, {"BTC": {"bitcoin"}}, NOW - 30))
        result = collect_listings(blocked, {"upbit": [{"symbol": "BTC", "englishName": "Bitcoin"}]}, None, NOW)
        self.assertEqual(result["bybit"]["assets"], {"BTC": ["Bitcoin"]})
        self.assertEqual(result["bybit"]["source"], "coingecko_recent_derivatives")
        self.assertEqual(result["bybit"]["observedAt"], NOW - 30)
        with self.assertRaises(ValueError):
            fallback_contracts(lambda url: {"tickers": invalid}, "bybit", NOW)


if __name__ == "__main__":
    unittest.main()
