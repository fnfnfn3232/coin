import unittest
import json
from datetime import datetime, timezone
from urllib.error import HTTPError

from spot_market import (BITGET_COINS, CMC_LISTINGS, CMC_QUOTES, PAPRIKA_TICKERS, SOURCES, build_spot_board,
                         build_references, collect_cmc_spot_caps, collect_paprika_caps, exchange_asset_names,
                         fill_board_supplies, merge_reference)
from spot_market import KUCOIN_CURRENCIES, collect_names, pack_spot_boards, pack_spot_catalogs, unpack_spot_catalogs, spot_pairs, spot_quotes
from spot_listing_notices import KST

NOW = 1800000000
ISO_NOW = datetime.fromtimestamp(NOW, timezone.utc).isoformat()


class SpotMarketTests(unittest.TestCase):
    def test_spot_upload_tables_preserve_exact_fields_and_legacy_boards(self):
        rows = [{"symbol": "BTC", "priceUsd": 1.234567890123, "flag": False, "supply": None, "zero": 0},
                {"symbol": "ETH", "priceUsd": 2.345678901234}]
        boards = {"kucoin": rows, "upbit": [{"symbol": "BTC"}], "bybit": []}
        packed = pack_spot_boards(boards)
        table = packed["kucoin"]["rowTable"]
        restored = [{key: row[index + 2] for index, key in enumerate(table["columns"]) if row[1] & (1 << index)} for row in table["rows"]]
        self.assertEqual(restored, rows)
        self.assertEqual(packed["upbit"], boards["upbit"])
        self.assertEqual(packed["bybit"], [])
        self.assertEqual(boards["kucoin"], rows)
        wide = [{str(index): index for index in range(53)}]
        self.assertEqual(pack_spot_boards({"kucoin": wide})["kucoin"], wide, "presence masks stay exactly representable by JavaScript")

    def test_private_reference_cache_packs_losslessly_and_reads_legacy_snapshots(self):
        ref = {"englishName": "Bitcoin", "marketCapUsd": 123456789.12345679, "circulatingSupply": None,
               "totalSupply": 21000000, "referencePriceUsd": 1.234567890123, "capUpdatedAt": NOW, "capSource": "spot_coinmarketcap_asset"}
        assets = {str(index): {**ref, **({"optional": ""} if index % 2 else {}), "zero": 0, "verified": False} for index in range(100)}
        catalogs = {"kucoin": {"names": {"BTC": "Bitcoin"}, "ids": {}, "cmc": {"checkedAt": NOW, "assets": assets}},
                    "_paprika_caps": {"checkedAt": NOW, "assets": assets}}
        packed = json.loads(json.dumps(pack_spot_catalogs(catalogs)))
        self.assertLess(len(json.dumps(packed)), len(json.dumps(catalogs)) * 0.65)
        self.assertEqual(unpack_spot_catalogs(packed), catalogs)
        self.assertEqual(unpack_spot_catalogs(catalogs), catalogs)
        self.assertEqual(catalogs["kucoin"]["cmc"]["assets"], assets, "packing cannot mutate the live references")
        packed["kucoin"]["cmc"]["assetsTable"]["rows"][0][1] = -1
        repaired = unpack_spot_catalogs(packed)["kucoin"]["cmc"]
        self.assertEqual(repaired["assets"], {})
        self.assertEqual(repaired["checkedAt"], 0, "a corrupt optional cache refetches instead of stopping market collection")

    def test_kucoin_official_names_usdt_filters_quotes_and_board(self):
        btc = {"symbol": "BTC-USDT", "baseCurrency": "BTC", "quoteCurrency": "USDT", "enableTrading": True,
               "st": True, "tradingStartTime": (NOW - 86400) * 1000}
        invalid = [{**btc, **change} for change in [
            {"symbol": "BTC-USDC", "quoteCurrency": "USDC"}, {"enableTrading": False}, {"enableTrading": "true"},
            {"tradingStartTime": (NOW + 60) * 1000}, {"symbol": "BTC-USDT-PERP"},
            {"baseCurrency": "BTC3L", "symbol": "BTC3L-USDT"}]]
        listings = {"code": "200000", "data": [btc, *invalid]}
        quotes = {"code": "200000", "data": {"time": NOW * 1000, "ticker": [
            {"symbol": "BTC-USDT", "last": "100"}, {"symbol": "BTC-USDC", "last": "1"}]}}
        self.assertEqual(spot_pairs("kucoin", listings, NOW), {"BTC": ("", str((NOW - 86400) * 1000))})
        self.assertEqual(spot_quotes("kucoin", quotes, NOW), {"BTCUSDT": (100, NOW)})
        with self.assertRaises(ValueError):
            spot_quotes("kucoin", {**quotes, "data": {**quotes["data"], "time": (NOW - 901) * 1000}}, NOW)
        with self.assertRaises(ValueError):
            spot_pairs("kucoin", {**listings, "code": "400000"}, NOW)
        with self.assertRaises(ValueError):
            spot_pairs("kucoin", {"code": "200000", "data": [btc, btc]}, NOW)
        def fetch(url):
            if url == SOURCES["kucoin"][0]: return listings
            if url == SOURCES["kucoin"][1]: return quotes
            if url == KUCOIN_CURRENCIES:
                return {"code": "200000", "data": [{"currency": "BTC", "fullName": "Bitcoin"}]}
            if "/exchanges/kucoin/" in url:
                return [{"pair": "BTC/USDT", "category": "Spot", "quote_currency_id": "usdt-tether",
                         "base_currency_id": "btc-bitcoin", "base_currency_name": "Bitcoin"}]
            raise AssertionError(url)
        catalog = collect_names(fetch, "kucoin", {}, NOW)
        self.assertEqual(catalog["names"], {"BTC": "Bitcoin"})
        self.assertEqual(catalog["ids"], {"BTC": "btc-bitcoin"})
        ref = {"referenceExchange": "upbit", "englishName": "Bitcoin", "priceUsd": 100,
               "marketCapUsd": 1000, "circulatingSupply": 10, "totalSupply": 20}
        rows, _, _, status = build_spot_board(fetch, "kucoin", fx=1300, candidates={"BTC": [ref]}, catalog=catalog, now=NOW)
        self.assertEqual(status, {"total": 1, "freshQuotes": 1})
        self.assertEqual(rows[0]["pair"], "BTC/USDT")
        self.assertEqual(rows[0]["englishName"], "Bitcoin")
        self.assertEqual(rows[0]["marketCapUsd"], 1000)
        self.assertEqual(rows[0]["circulatingSupply"], 10)
        self.assertEqual(rows[0]["totalSupply"], 20)
        self.assertEqual(rows[0]["spotSpecialTreatmentAt"], NOW)
        self.assertEqual(rows[0]["spotListingDate"], datetime.fromtimestamp(NOW - 86400, timezone.utc).astimezone(KST).date().isoformat())

    def test_kucoin_currency_names_survive_optional_provider_failure(self):
        def fetch(url):
            if url == KUCOIN_CURRENCIES:
                return {"code": "200000", "data": [{"currency": "BTC", "fullName": "Bitcoin"}]}
            raise OSError("optional provider unavailable")
        catalog = collect_names(fetch, "kucoin", {}, NOW)
        self.assertEqual(catalog["names"], {"BTC": "Bitcoin"})
        self.assertEqual(catalog["ids"], {})
        self.assertNotIn("error", catalog)

    def test_gate_usdt_spot_filters_and_quote_identity(self):
        btc = {"id": "BTC_USDT", "base": "BTC", "base_name": "Bitcoin", "quote": "USDT", "type": "normal",
               "trade_status": "tradable", "buy_start": NOW - 86400, "st_tag": True}
        invalid = [{**btc, **change} for change in [
            {"id": "BTC_USDC", "quote": "USDC"}, {"trade_status": "untradable"}, {"buy_start": NOW + 60},
            {"type": "premarket"}, {"base": "AAPLX", "id": "AAPLX_USDT", "base_name": "Apple xStock"},
            {"base": "BTC3L", "id": "BTC3L_USDT", "base_name": "BTC3L"}, {"id": "BTC_USDT_PERP"}]]
        self.assertEqual(spot_pairs("gateio", [btc, *invalid], NOW), {"BTC": ("Bitcoin", str((NOW - 86400) * 1000))})
        self.assertEqual(spot_quotes("gateio", [{"currency_pair": "BTC_USDT", "last": "100"},
                                             {"currency_pair": "BTC_USDC", "last": "1"}], NOW), {"BTCUSDT": (100, NOW)})
        def fetch(url):
            if url == SOURCES["gateio"][0]: return [btc, *invalid]
            if url == SOURCES["gateio"][1]: return [{"currency_pair": "BTC_USDT", "last": "100"}]
            raise AssertionError(url)
        ref = {"referenceExchange": "upbit", "englishName": "Bitcoin", "priceUsd": 100,
               "marketCapUsd": 1000, "circulatingSupply": 10, "totalSupply": 20}
        rows, _, _, status = build_spot_board(fetch, "gateio", fx=1300, candidates={"BTC": [ref]},
            catalog={"asOf": NOW, "names": {}, "ids": {}}, now=NOW)
        self.assertEqual(status, {"total": 1, "freshQuotes": 1})
        self.assertEqual(rows[0]["pair"], "BTC/USDT")
        self.assertEqual(rows[0]["marketCapUsd"], 1000)
        self.assertEqual(rows[0]["priceUpdatedAt"], NOW)
        self.assertEqual(rows[0]["spotSpecialTreatmentAt"], NOW)
        self.assertEqual(rows[0]["spotListingDate"], datetime.fromtimestamp(NOW - 86400, timezone.utc).astimezone(KST).date().isoformat())

    def test_gate_official_ticker_shaped_names_can_use_verified_references(self):
        self.assertEqual(build_references({"SUI": "Sui"}, {"SUI": [{"referenceExchange": "upbit", "englishName": "Sui",
            "priceUsd": 1, "marketCapUsd": 100}]}, allow_ticker_names=True)["SUI"]["marketCapUsd"], 100)

    def test_supply_is_filled_per_field_not_only_from_the_first_cap_row(self):
        names = {"KSM": "Kusama"}
        sources = {"KSM": [
            {"referenceExchange": "upbit", "englishName": "Kusama", "priceUsd": 2.6, "marketCapUsd": 50e6, "totalSupply": 20e6},
            {"referenceExchange": "binance", "englishName": "Kusama", "priceUsd": 2.6,
             "marketCapUsd": 50e6, "circulatingSupply": 19e6, "totalSupply": 20e6},
            {"englishName": "Different token", "priceUsd": 2.6, "circulatingSupply": 100e9, "totalSupply": 200e9},
        ]}
        ref = build_references(names, sources)["KSM"]
        self.assertEqual(ref["circulatingSupply"], 19e6)
        self.assertEqual(ref["totalSupply"], 20e6)
        self.assertEqual(ref["referenceExchange"], "upbit")
        sources["KSM"][1]["supplyIdentityVerified"] = False
        self.assertIsNone(build_references(names, sources)["KSM"]["circulatingSupply"])

    def test_sparse_cap_provider_cannot_erase_verified_exchange_supply_or_cap(self):
        instrument = {"symbol": "KSMUSDT", "baseCoin": "KSM", "quoteCoin": "USDT", "status": "online",
                      "category": "SPOT", "symbolType": "crypto", "fullName": "Kusama", "launchTime": "1663585620000"}
        def fetch(url):
            if url == SOURCES["bitget"][0]:
                return {"code": "00000", "data": [instrument]}
            if url == SOURCES["bitget"][1]:
                return {"code": "00000", "data": [{"symbol": "KSMUSDT", "ts": NOW * 1000, "lastPr": "2.6"}]}
            raise AssertionError("Complete exchange data does not need a CMC request: " + url)
        candidate = {"referenceExchange": "binance", "englishName": "Kusama", "priceUsd": 2.6,
                     "marketCapUsd": 50e6, "circulatingSupply": 19e6, "totalSupply": 20e6, "logo": "verified-logo"}
        paprika = {"ksm-kusama": {"englishName": "Kusama", "referencePriceUsd": 2.6, "marketCapUsd": 66791,
                                  "circulatingSupply": None, "totalSupply": 16e6,
                                  "capSource": "spot_coinpaprika_asset", "capUpdatedAt": NOW}}
        catalog = {"asOf": NOW, "names": {"KSM": "Kusama"}, "ids": {"KSM": "ksm-kusama"}}
        rows, refs, _, _ = build_spot_board(fetch, "bitget", fx=1300, candidates={"KSM": [candidate]},
                                           catalog=catalog, paprika_caps=paprika, now=NOW)
        for ref in (rows[0], refs["KSM"]):
            self.assertEqual(ref["marketCapUsd"], 50e6)
            self.assertEqual(ref["circulatingSupply"], 19e6)
            self.assertEqual(ref["totalSupply"], 20e6)
            self.assertEqual(ref["logo"], "verified-logo")
            self.assertEqual(ref["capSource"], "spot_verified_reference")

    def test_cmc_is_requested_for_missing_supply_even_when_paprika_cap_exists(self):
        item = {"id": 9288, "symbol": "JUV", "name": "Juventus Fan Token",
                "circulating_supply": 16e6, "total_supply": 20e6,
                "quote": {"USD": {"price": 0.23, "market_cap": 3.68e6, "last_updated": ISO_NOW}}}
        called = []
        def fetch(url):
            called.append(url)
            return {"status": {"error_code": 0}, "data": [item]}
        result = collect_cmc_spot_caps(fetch, "bybit", {"JUV": "Juventus Fan Token"},
            {"JUV": {"capSource": "spot_coinpaprika_asset", "marketCapUsd": 1.7e6, "totalSupply": 20e6}}, {}, NOW)
        self.assertEqual(called, [CMC_LISTINGS])
        self.assertEqual(result["assets"]["JUV"]["circulatingSupply"], 16e6)
        self.assertEqual(result["assets"]["JUV"]["totalSupply"], 20e6)

    def test_conflicting_caps_do_not_choose_an_arbitrary_external_cap(self):
        candidates = {"AAA": [
            {"englishName": "Example", "priceUsd": 1, "marketCapUsd": 10},
            {"englishName": "Example", "priceUsd": 1, "marketCapUsd": 10000},
        ]}
        self.assertIsNone(build_references({"AAA": "Example"}, candidates)["AAA"]["marketCapUsd"])

    def test_cmc_supply_is_used_without_inventing_a_missing_market_cap(self):
        item = {"id": 1234, "symbol": "AAA", "name": "Example", "circulating_supply": 10, "total_supply": 100,
                "quote": {"USD": {"price": 2, "market_cap": None, "last_updated": ISO_NOW}}}
        result = collect_cmc_spot_caps(lambda url: {"status": {"error_code": 0}, "data": [item]},
                                       "bybit", {"AAA": "Example"}, {}, {}, NOW)
        self.assertEqual(result["assets"]["AAA"]["circulatingSupply"], 10)
        self.assertEqual(result["assets"]["AAA"]["totalSupply"], 100)
        self.assertIsNone(result["assets"]["AAA"]["marketCapUsd"])

    def test_conflicting_exchange_caps_are_rechecked_by_cmc_not_replaced_with_paprika(self):
        instrument = {"symbol": "SCRUSDT", "baseCoin": "SCR", "quoteCoin": "USDT", "status": "online",
                      "category": "SPOT", "symbolType": "crypto", "fullName": "Scroll"}
        candidates = {"SCR": [
            {"referenceExchange": "bithumb", "englishName": "Scroll", "priceUsd": 1, "marketCapUsd": 19,
             "circulatingSupply": 19, "totalSupply": 100},
            {"referenceExchange": "binance", "englishName": "Scroll", "priceUsd": 1, "marketCapUsd": 56,
             "circulatingSupply": 56, "totalSupply": 100},
        ]}
        paprika = {"scr-scroll": {"englishName": "Scroll", "referencePriceUsd": 1, "marketCapUsd": 19,
                                   "circulatingSupply": None, "totalSupply": 100,
                                   "capSource": "spot_coinpaprika_asset", "capUpdatedAt": NOW}}
        cmc = {"id": 26998, "symbol": "SCR", "name": "Scroll", "circulating_supply": 56, "total_supply": 100,
               "quote": {"USD": {"price": 1, "market_cap": 56, "last_updated": ISO_NOW}}}
        def fetch(url):
            if url == SOURCES["bitget"][0]:
                return {"code": "00000", "data": [instrument]}
            if url == SOURCES["bitget"][1]:
                return {"code": "00000", "data": [{"symbol": "SCRUSDT", "ts": NOW * 1000, "lastPr": "1"}]}
            if url == BITGET_COINS:
                return {"code": "00000", "data": [{"coin": "SCR", "chains": []}]}
            self.assertEqual(url, CMC_LISTINGS)
            return {"status": {"error_code": 0}, "data": [cmc]}
        catalog = {"asOf": NOW, "names": {"SCR": "Scroll"}, "ids": {"SCR": "scr-scroll"}}
        rows, _, _, _ = build_spot_board(fetch, "bitget", fx=1300, candidates=candidates,
                                         catalog=catalog, paprika_caps=paprika, now=NOW)
        self.assertEqual(rows[0]["marketCapUsd"], 56)
        self.assertEqual(rows[0]["circulatingSupply"], 56)
        self.assertEqual(rows[0]["totalSupply"], 100)
        self.assertEqual(rows[0]["capSource"], "spot_coinmarketcap_asset")

    def test_supply_merge_never_builds_over_100_percent_from_different_snapshots(self):
        merged = merge_reference({"totalSupply": 10}, {"circulatingSupply": 20})
        self.assertIsNone(merged["circulatingSupply"])
        self.assertEqual(merged["totalSupply"], 10)
        merged = merge_reference({"circulatingSupply": 20}, {"totalSupply": 10})
        self.assertIsNone(merged["totalSupply"])
        self.assertEqual(merged["circulatingSupply"], 20)

    def test_all_primary_boards_fill_missing_supply_without_overwriting_native_values(self):
        boards = {
            "upbit": [{"symbol": "AAA", "englishName": "Example", "priceUsd": 1, "totalSupply": 100}],
            "bithumb": [{"symbol": "AAA", "englishName": "Example", "priceUsd": 1, "circulatingSupply": 50}],
            "coinbase": [{"symbol": "BBB", "englishName": "Another", "priceUsd": 2}],
            "binance": [{"symbol": "AAA", "englishName": "Example", "priceUsd": 1, "circulatingSupply": 60, "totalSupply": 100}],
        }
        cmc = {"BBB": [{"englishName": "Another", "priceUsd": 2, "circulatingSupply": 10, "totalSupply": 30}],
               "AAA": [{"englishName": "Wrong asset", "priceUsd": 1, "circulatingSupply": 1000, "totalSupply": 2000}]}
        counts = fill_board_supplies(boards, cmc)
        self.assertEqual(counts, {"upbit": 1, "bithumb": 1, "coinbase": 1, "binance": 0})
        self.assertEqual(boards["upbit"][0]["circulatingSupply"], 50)
        self.assertEqual(boards["bithumb"][0]["circulatingSupply"], 50)
        self.assertEqual(boards["bithumb"][0]["totalSupply"], 100)
        self.assertEqual(boards["coinbase"][0]["circulatingSupply"], 10)
        self.assertEqual(boards["coinbase"][0]["totalSupply"], 30)

    def test_bitget_excludes_noncrypto_halted_and_non_usdt(self):
        def pair(base, **updates):
            return {"symbol": base + "USDT", "baseCoin": base, "quoteCoin": "USDT",
                    "category": "SPOT", "status": "online", "symbolType": "crypto",
                    "instrumentType": "crypto", "fullName": "Concrete", **updates}

        pairs = [pair("CT"), pair("HALT", status="offline"), pair("STOCK", symbolType="stock"),
                 pair("OTHER", quoteCoin="USDC"), pair("FUT", category="USDT-FUTURES"), pair("ODD", symbol="OTHERUSDT")]
        candidates = {"CT": [
            {"englishName": "CyberTime", "priceUsd": 0.4, "marketCapUsd": 138e12},
            {"englishName": "Concrete", "priceUsd": 0.4, "marketCapUsd": 10e6, "circulatingSupply": 25e6},
        ]}

        def fetch(url):
            if url == SOURCES["bitget"][0]:
                return {"code": "00000", "data": pairs}
            if url == SOURCES["bitget"][1]:
                return {"code": "00000", "data": [{"symbol": "CTUSDT", "ts": NOW * 1000, "lastPr": "0.4"}]}
            return []

        rows, _, _, status = build_spot_board(fetch, "bitget", fx=1300, candidates=candidates, now=NOW)
        self.assertEqual([row["symbol"] for row in rows], ["CT"])
        self.assertEqual(rows[0]["marketCapUsd"], 10e6)
        self.assertEqual(rows[0]["priceKrw"], 520)
        self.assertEqual(status["freshQuotes"], 1)

    def test_bybit_uses_exchange_specific_name_and_never_ticker_only(self):
        def fetch(url):
            if url == SOURCES["bybit"][0]:
                rows = [{"symbol": f"{base}USDT", "baseCoin": base, "quoteCoin": "USDT", "status": "Trading", "symbolType": kind}
                        for base, kind in (("AI", ""), ("UNKNOWN", ""), ("AAPLX", "xstocks"))]
            elif url == SOURCES["bybit"][1]:
                rows = [{"symbol": f"{base}USDT", "lastPrice": "0.02"} for base in ("AI", "UNKNOWN")]
            else:
                return [{"pair": "AI/USDT", "category": "Spot", "quote_currency_id": "usdt-tether",
                         "base_currency_id": "ai-sleepless-ai", "base_currency_name": "Sleepless AI"}]
            return {"retCode": 0, "time": NOW * 1000, "result": {"category": "spot", "list": rows}}

        candidates = {
            "AI": [{"englishName": "Gensyn", "priceUsd": 0.02, "marketCapUsd": 123},
                   {"englishName": "Sleepless AI", "priceUsd": 0.02, "marketCapUsd": 456}],
            "UNKNOWN": [{"englishName": "Other project", "priceUsd": 0.02, "marketCapUsd": 123}],
        }
        rows, _, _, _ = build_spot_board(fetch, "bybit", fx=1300, candidates=candidates, now=NOW)
        self.assertEqual([(row["symbol"], row["marketCapUsd"]) for row in rows], [("AI", 456), ("UNKNOWN", None)])

    def test_source_block_preserves_previous_timestamp_and_expires_cap(self):
        def fetch(url):
            raise HTTPError(url, 403, "Forbidden", None, None)

        old = {"symbol": "BTC", "priceUsd": 10, "priceUpdatedAt": NOW - 200,
               "marketCapUsd": 100, "capUpdatedAt": NOW - 25000}
        rows, _, _, status = build_spot_board(fetch, "bybit", {"boards": {"bybit": [old]}}, fx=1300, candidates={}, now=NOW)
        self.assertTrue(status["browserSource"])
        self.assertTrue(rows[0]["priceStale"])
        self.assertEqual(rows[0]["priceUpdatedAt"], NOW - 200)
        self.assertIsNone(rows[0]["marketCapUsd"])
        self.assertEqual(old["marketCapUsd"], 100)

    def test_conflicting_identity_is_excluded(self):
        base = {"pair": "AI/USDT", "category": "Spot", "quote_currency_id": "usdt-tether"}
        tickers = [{**base, "base_currency_id": asset, "base_currency_name": name}
                   for asset, name in (("ai-sleepless-ai", "Sleepless AI"), ("ai-gensyn", "Gensyn"))]
        self.assertEqual(exchange_asset_names(lambda _: tickers, "bybit-spot"), {})

    def test_paprika_uses_asset_id_not_symbol_and_does_not_invent_supply(self):
        def ticker(asset_id, cap, updated=ISO_NOW):
            return {"id": asset_id, "name": "XRP", "symbol": "XRP", "last_updated": updated,
                    "quotes": {"USD": {"price": 2, "market_cap": cap}}}

        catalog = {"asOf": NOW, "ids": {"XRP": "xrp-xrp", "OLD": "old-coin"}, "names": {"XRP": "XRP"}}
        payload = [ticker("xrp-xrp", 70e9), ticker("xrp-fake", 138e12), ticker("old-coin", 3, "2020-01-01T00:00:00Z")]
        cache = collect_paprika_caps(lambda url: payload if url == PAPRIKA_TICKERS else None, {"bybit": catalog}, None, NOW)
        self.assertEqual(set(cache["assets"]), {"xrp-xrp"})
        ref = cache["assets"]["xrp-xrp"]
        self.assertEqual(ref["marketCapUsd"], 70e9)
        self.assertIsNone(ref["circulatingSupply"])
        self.assertEqual(ref["capUpdatedAt"], NOW)

        def unavailable(url):
            raise HTTPError(url, 429, "Too Many Requests", None, None)

        fallback = collect_paprika_caps(unavailable, {"bybit": catalog}, cache, NOW + 1900)
        self.assertEqual(fallback["assets"]["xrp-xrp"]["capUpdatedAt"], NOW)
        self.assertIn("429", fallback["error"])

    def test_cmc_uses_bitget_contract_for_shared_ticker_and_rejects_bad_cap(self):
        correct_address = "0x" + "1" * 40

        def candidate(asset_id, address, cap):
            return {"id": asset_id, "symbol": "CT", "name": "Concrete", "circulating_supply": 10,
                    "platform": {"token_address": address},
                    "quote": [{"symbol": "USD", "price": 2, "market_cap": cap, "last_updated": ISO_NOW}]}

        good = candidate(42253, correct_address, 20)
        wrong = candidate(1, "0x" + "2" * 40, 138e12)

        def fetch(url):
            if url == BITGET_COINS:
                return {"code": "00000", "data": [{"coin": "CT", "chains": [{"contractAddress": correct_address}]}]}
            self.assertEqual(url, CMC_LISTINGS)
            return {"status": {"error_code": 0}, "data": [wrong, good]}

        result = collect_cmc_spot_caps(fetch, "bitget", {"CT": "Concrete"}, {}, None, NOW)
        self.assertEqual(result["assets"]["CT"]["spotAssetId"], "42253")
        self.assertEqual(result["assets"]["CT"]["marketCapUsd"], 20)
        good["quote"][0]["market_cap"] = 138e12
        rejected = collect_cmc_spot_caps(fetch, "bitget", {"CT": "Concrete"}, {}, None, NOW)
        self.assertEqual(rejected["assets"], {})

    def test_kor_uses_reviewed_contract_and_reported_supply_outside_bulk_list(self):
        item = {"id": 42772, "symbol": "KOR", "name": "Kor Protocol",
                "platform": {"slug": "base", "token_address": "0xD3679306360705ba3580BC4130b56460FB4e6926"},
                "circulating_supply": 0, "self_reported_circulating_supply": 2286666667,
                "total_supply": 10000000000,
                "quote": [{"symbol": "USD", "price": 0.0011, "market_cap": 0, "last_updated": ISO_NOW}]}

        def fetch(url):
            if url == CMC_LISTINGS:
                return {"status": {"error_code": 0}, "data": [{"id": 1, "symbol": "BTC"}]}
            if url == CMC_QUOTES + "?id=42772&convert=USD":
                return {"status": {"error_code": 0}, "data": [item]}
            if url == SOURCES["bybit"][0]:
                raise HTTPError(url, 403, "Forbidden", None, None)
            raise AssertionError(url)

        rows, refs, cache, status = build_spot_board(fetch, "bybit", fx=1350, candidates={}, catalog={}, now=NOW)
        self.assertTrue(status["browserSource"])
        self.assertEqual(rows, [])
        kor = refs["KOR"]
        self.assertEqual(kor["verifiedListingKey"], "1331")
        self.assertEqual(kor["capSource"], "spot_coinmarketcap_reported")
        self.assertEqual(kor["circulatingSupply"], 2286666667)
        self.assertAlmostEqual(kor["marketCapUsd"], 2286666667 * 0.0011)
        self.assertEqual(cache["cmc"]["error"], "")

        item["quote"][0]["market_cap"] = 2500000
        _, refs, _, _ = build_spot_board(fetch, "bybit", fx=1350, candidates={}, catalog={}, now=NOW)
        self.assertEqual(refs["KOR"]["capSource"], "spot_coinmarketcap_asset")
        self.assertIsNone(refs["KOR"]["circulatingSupply"])

        item["platform"]["token_address"] = "0x" + "1" * 40
        _, refs, _, _ = build_spot_board(fetch, "bybit", fx=1350, candidates={}, catalog={}, now=NOW)
        self.assertIsNone(refs["KOR"]["marketCapUsd"])

    def test_kor_launch_supply_fallback_survives_cmc_rate_limit_and_expires(self):
        now = 1794142256
        instrument = {"symbol": "KORUSDT", "baseCoin": "KOR", "quoteCoin": "USDT", "status": "online",
                      "category": "SPOT", "symbolType": "crypto", "fullName": "KOR Protocol", "launchTime": "1793800800000"}

        def fetch(url):
            if url == SOURCES["bitget"][0]:
                return {"code": "00000", "data": [instrument]}
            if url == SOURCES["bitget"][1]:
                return {"code": "00000", "data": [{"symbol": "KORUSDT", "ts": now * 1000, "lastPr": "0.0011"}]}
            if url == BITGET_COINS:
                return {"code": "00000", "data": [{"coin": "KOR", "chains": []}]}
            if url == SOURCES["bybit"][0]:
                raise HTTPError(url, 403, "Forbidden", None, None)
            raise HTTPError(url, 429, "Too Many Requests", None, None)

        rows, _, _, _ = build_spot_board(fetch, "bitget", fx=1350, candidates={}, catalog={}, now=now)
        self.assertEqual(rows[0]["capSource"], "spot_launch_supply_estimate")
        self.assertAlmostEqual(rows[0]["marketCapUsd"], 2286666667 * 0.0011)
        self.assertEqual(rows[0]["capUpdatedAt"], now)
        _, refs, _, _ = build_spot_board(fetch, "bybit", fx=1350, candidates={}, catalog={}, now=now)
        self.assertEqual(refs["KOR"]["verifiedListingKey"], "1331")
        self.assertEqual(refs["KOR"]["circulatingSupply"], 2286666667)
        self.assertIsNone(refs["KOR"]["marketCapUsd"])
        _, refs, _, _ = build_spot_board(fetch, "bybit", fx=1350, candidates={}, catalog={}, now=NOW)
        self.assertIsNone(refs["KOR"]["circulatingSupply"])

        instrument["launchTime"] = "1794000000000"
        rows, _, _, _ = build_spot_board(fetch, "bitget", fx=1350, candidates={}, catalog={}, now=now)
        self.assertIsNone(rows[0]["marketCapUsd"])


if __name__ == "__main__":
    unittest.main()
