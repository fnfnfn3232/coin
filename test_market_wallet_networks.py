import unittest
from market_wallet_networks import SOURCES, collect_market_wallet_networks, parse_catalog, parse_robinhood, row_identity

NOW = 1800000000


class NetworkTests(unittest.TestCase):
    def test_exchange_catalogs_keep_paused_networks_and_ignore_hidden_or_delisted_assets(self):
        self.assertEqual(parse_catalog("binance", {"code": "000000", "data": [
            {"coin": "BTC", "networkList": [{"name": "Bitcoin", "depositEnable": False, "withdrawEnable": False},
                {"name": "Ethereum"}, {"name": "hidden", "depositHideEnable": True, "withdrawHideEnable": True}]}
        ]}), {"BTC": ["Bitcoin", "Ethereum"]})
        self.assertEqual(parse_catalog("coinbase", [{"id": "USDT", "supported_networks": [{"name": "Ethereum", "status": "offline"}]}]),
                         {"USDT": ["Ethereum"]})
        self.assertEqual(parse_catalog("bitget", {"code": "00000", "data": [{"coin": "USDT", "chains": [{"chain": "ERC20"}, {"chain": "TRC20"}]}]}),
                         {"USDT": ["Ethereum (ERC20)", "Tron (TRC20)"]})
        self.assertEqual(parse_catalog("gateio", [{"currency": "CITY", "chains": [{"name": "CHZ2", "deposit_disabled": True}]},
                                                {"currency": "OLD", "delisted": True, "chains": [{"name": "ETH"}]}]), {"CITY": ["Chiliz"]})

    def test_invalid_conflicting_and_empty_catalogs_fail_closed(self):
        for payload in [[], {}, {"code": "error", "data": []}]:
            with self.assertRaises((ValueError, AttributeError)):
                parse_catalog("bitget", payload)
        with self.assertRaises(ValueError):
            parse_catalog("gateio", [{"currency": "BTC", "chains": [{"name": "BTC"}]},
                                    {"currency": "BTC", "chains": [{"name": "ETH"}]}])

    def test_cache_is_exchange_and_listing_identity_scoped_and_never_renews_failed_clocks(self):
        boards = {exchange: [{"symbol": "BTC", "pair": "BTC/USDT", "englishName": "Bitcoin"}] for exchange in ["binance", "bybit"]}
        calls = []
        def fetch(url):
            calls.append(url)
            return {"code": "000000", "data": [{"coin": "BTC", "networkList": [{"name": "Bitcoin"}]}]}
        first = collect_market_wallet_networks(boards, {}, fetch, None, now=NOW)
        self.assertEqual(len(calls), 1)
        self.assertEqual(first["binance"]["assets"]["BTC"]["names"], ["Bitcoin"])
        self.assertEqual(first["bybit"]["assets"], {})
        self.assertEqual(collect_market_wallet_networks(boards, first, fetch, None, now=NOW + 100), first)
        self.assertEqual(len(calls), 1)
        def fail(_):
            raise RuntimeError("not logged")
        old = collect_market_wallet_networks(boards, first, fail, None, now=NOW + 1900)
        self.assertEqual(old["binance"]["checkedAt"], NOW)
        self.assertTrue(old["binance"]["stale"])
        boards["binance"][0]["englishName"] = "Another Asset"
        changed = collect_market_wallet_networks(boards, old, fail, None, now=NOW + 2000)
        self.assertEqual(changed["binance"]["assets"], {})
        expired = collect_market_wallet_networks(boards, first, fail, None, now=NOW + 86401)
        self.assertEqual(expired["binance"]["assets"], {})

    def test_domestic_networks_reuse_existing_feeds_and_match_bithumb_coin_ids(self):
        row = {"symbol": "BTC", "pair": "BTC/KRW", "englishName": "Bitcoin", "coinType": "C0101"}
        def no_fetch(_):
            self.fail("domestic feed must be reused")
        result = collect_market_wallet_networks({"upbit": [row], "bithumb": [row]}, {}, no_fetch, no_fetch, now=NOW,
            upbit={"checkedAt": NOW, "assets": {"BTC": [{"name": "Bitcoin"}]}},
            bithumb={"assets": {"BTC": {"coinType": "C0101", "networksCheckedAt": NOW, "networks": [{"name": "Bitcoin"}]}}})
        self.assertEqual(result["upbit"]["assets"]["BTC"]["names"], ["Bitcoin"])
        self.assertEqual(result["bithumb"]["assets"]["BTC"]["identity"], row_identity(row))
        result = collect_market_wallet_networks({"bithumb": [row]}, {}, no_fetch, no_fetch, now=NOW,
            bithumb={"assets": {"BTC": {"coinType": "C0999", "networksCheckedAt": NOW, "networks": [{"name": "Ethereum"}]}}})
        self.assertEqual(result["bithumb"]["assets"], {})

    def test_malformed_cached_metadata_does_not_stop_the_market_refresh(self):
        row = {"symbol": "BTC", "pair": "BTC/USDT"}
        def fetch(_):
            return {"code": "000000", "data": [{"coin": "BTC", "networkList": [{"name": "Bitcoin"}]}]}
        for previous in [{"binance": ["bad"]}, {"binance": {"source": SOURCES["binance"],
                "checkedAt": NOW, "assets": [], "nextCheckAt": "bad"}}]:
            result = collect_market_wallet_networks({"binance": [row]}, previous, fetch, None, now=NOW)
            self.assertEqual(result["binance"]["assets"]["BTC"]["names"], ["Bitcoin"])

    def test_robinhood_parses_only_the_transfer_section_and_unions_explicit_networks(self):
        subjects = ", ".join(f"Asset (TEST{i})" for i in range(30))
        html = f"<li>Fake (FAKE): We currently support withdrawals to Ethereum addresses</li><h2>Supported address formats for crypto transfers</h2><ul><li>{subjects}: We currently support withdrawals to Ethereum addresses.</li><li>USDC (USDC): We currently support Arbitrum, Base, Ethereum, Optimism, Polygon, Solana and native USDC addresses.</li><li>Robinhood Chain: Ethereum (ETH), Global Dollar (USDG), and Cash Cat (CASHCAT) are currently available for transfers on Robinhood Chain.</li></ul><h2>Other</h2><li>Wrong (WRONG): We currently support withdrawals to Ethereum addresses</li>"
        assets = parse_robinhood(html)
        self.assertNotIn("FAKE", assets)
        self.assertNotIn("WRONG", assets)
        self.assertEqual(assets["ETH"], ["Robinhood Chain"])
        self.assertEqual(assets["USDC"], ["Arbitrum", "Base", "Ethereum", "Optimism", "Polygon", "Solana"])
        with self.assertRaises(ValueError):
            parse_robinhood("<h2>Supported coins</h2><li>Bitcoin (BTC)</li>")


if __name__ == "__main__":
    unittest.main()
