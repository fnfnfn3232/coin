import unittest
from datetime import datetime
from unittest.mock import patch

from bithumb_audit import KST, SOURCE, collect_bithumb_audit, internal_supply, quantity, supported_networks

NOW = int(datetime(2026, 12, 8, 1, 42, 49, tzinfo=KST).timestamp())
SUPPLY = {"status": 200, "data": {"coinType": "C0101", "mktType": "C0100", "accumulationDepositAmt": "49491",
           "depositChangeRate": "-0.02", "timestamp": "2026-12-08 01:40:29"}}
NETWORKS = {"status": 200, "data": {"coinType": "C0101", "coinSymbol": "BTC", "networkInfoList": [
    {"networkKey": "N0101", "networkName": "Bitcoin", "isDepositAvailable": True, "isWithdrawAvailable": False}]}}
MARKETS = [{"coinType": "C0101", "symbol": "BTC", "pair": "BTC/KRW", "englishName": "Bitcoin"}]


class BithumbAuditTests(unittest.TestCase):
    def test_video_field_comes_from_internal_deposit_not_global_supply(self):
        value = internal_supply(SUPPLY, "C0101", NOW)
        self.assertEqual(value["quantity"], "49491")
        self.assertEqual(value["changeRate"], "-0.02")
        self.assertEqual(value["sourceAt"], NOW - 140)
        self.assertEqual(value["checkedAt"], NOW)
        self.assertEqual(supported_networks(NETWORKS, "C0101", "BTC"), [
            {"key": "N0101", "name": "Bitcoin", "deposit": True, "withdraw": False}])

    def test_zero_is_real_but_missing_negative_invalid_and_future_values_are_not_zero(self):
        self.assertEqual(quantity("0"), "0")
        self.assertEqual(quantity(0), "0")
        self.assertEqual(quantity("12345678901234567890.123456789012345678"), "12345678901234567890.123456789012345678")
        for invalid in (False, None, "", "-", "NaN", "-1", "1e9", "1,000"):
            self.assertIsNone(quantity(invalid))
        for change in ({"accumulationDepositAmt": "-1"}, {"timestamp": "2026-12-09 01:40:29"},
                       {"timestamp": "2026-02-31 00:00:00"}, {"coinType": "C9999"}, {"mktType": "C0101"}):
            with self.assertRaises(ValueError):
                internal_supply({"status": 200, "data": {**SUPPLY["data"], **change}}, "C0101", NOW)

    def test_network_identity_and_boolean_status_are_strict(self):
        with self.assertRaises(ValueError):
            supported_networks(NETWORKS, "C0101", "ETH")
        with self.assertRaises(ValueError):
            supported_networks({"status": 200, "data": {**NETWORKS["data"], "networkInfoList": [
                {**NETWORKS["data"]["networkInfoList"][0], "isWithdrawAvailable": "false"}]}}, "C0101", "BTC")

    def test_shared_snapshot_reuses_successes_and_failures_cannot_erase_prior_clocks(self):
        calls = []
        def fetch(url):
            calls.append(url)
            return SUPPLY if "/accumulation/" in url else NETWORKS
        result = collect_bithumb_audit(fetch, MARKETS, now=NOW)
        self.assertEqual(len(calls), 2)
        self.assertEqual(result["source"], SOURCE)
        again = collect_bithumb_audit(fetch, MARKETS, result, now=NOW + 60)
        self.assertEqual(len(calls), 2)
        def failed(url):
            calls.append(url)
            raise OSError("unavailable")
        stale = collect_bithumb_audit(failed, MARKETS, again, now=NOW + 700)["assets"]["BTC"]
        self.assertEqual(stale["quantity"], "49491")
        self.assertEqual(stale["sourceAt"], NOW - 140)
        self.assertEqual(stale["checkedAt"], NOW)
        self.assertTrue(stale["quantityError"])
        self.assertEqual(stale["networks"], result["assets"]["BTC"]["networks"])
        renamed = collect_bithumb_audit(failed, [{**MARKETS[0], "englishName": "Different Bitcoin"}], result, now=NOW + 700)["assets"]["BTC"]
        self.assertNotIn("quantity", renamed)
        self.assertEqual(collect_bithumb_audit(fetch, [], result, now=NOW)["assets"], {})

    def test_source_clock_cannot_move_backwards(self):
        previous = collect_bithumb_audit(lambda url: SUPPLY if "/accumulation/" in url else NETWORKS, MARKETS, now=NOW)
        older = {"status": 200, "data": {**SUPPLY["data"], "timestamp": "2026-12-08 01:39:00", "accumulationDepositAmt": "123"}}
        value = collect_bithumb_audit(lambda url: older, MARKETS, previous, now=NOW + 700)["assets"]["BTC"]
        self.assertEqual(value["quantity"], "49491")
        self.assertEqual(value["checkedAt"], NOW)
        self.assertTrue(value["quantityError"])

    def test_long_collection_records_response_time_not_batch_start(self):
        clock = [NOW]
        def fetch(url):
            clock[0] = NOW + 120
            return {"status": 200, "data": {**SUPPLY["data"], "timestamp": "2026-12-08 01:44:29"}} if "/accumulation/" in url else NETWORKS
        with patch("bithumb_audit.time.time", side_effect=lambda: clock[0]):
            value = collect_bithumb_audit(fetch, MARKETS)["assets"]["BTC"]
        self.assertEqual(value["quantity"], "49491")
        self.assertEqual(value["checkedAt"], NOW + 120)
        self.assertEqual(value["networksCheckedAt"], NOW + 120)
        self.assertNotIn("quantityError", value)


if __name__ == "__main__":
    unittest.main()
