import unittest
import json
from pathlib import Path
from unittest.mock import patch
from datetime import datetime, timezone

from spot_listing_notices import (
    BITGET_LABELS, BITGET_SYMBOLS, NoticeBlocks, bitget_ends, bitget_special_treatment,
    collect_listing_notices, parse_bithumb_listing, parse_bybit_delisting, parse_bybit_listing,
    parse_upbit_listing, upbit_dates, UPBIT, UPBIT_BACKUP, parse_binance_listing, parse_coinbase_listing,
    archived_global_dates,
)


class SpotListingNoticeTests(unittest.TestCase):
    def test_fresh_server_documents_recover_dates_without_runner_access_to_the_official_api(self):
        now = 1797500000
        source = {"version": 1, "checkedAt": now * 1000, "source": UPBIT, "incomplete": False,
                  "notices": [{"id": "123", "title": "예시(AAA) 신규 거래지원 안내 (BTC 마켓)",
                               "first_listed_at": "2026-12-17T10:00:00+09:00",
                               "body": "오늘 예시(AAA)가 업비트 BTC 마켓에 추가됩니다."}]}
        def blocked(_):
            self.fail("fresh verified server documents need no runner upstream request")
        result = upbit_dates(blocked, source, now)
        self.assertEqual(result["AAA/BTC"]["date"], "2026-12-17")
        self.assertFalse(result.incomplete)
        source["incomplete"] = True
        self.assertTrue(upbit_dates(blocked, source, now).incomplete)

    def test_stale_or_untrusted_server_documents_never_override_official_sources(self):
        from unittest.mock import Mock
        for source in [{"version": 1}, {"version": 1, "checkedAt": 1, "source": UPBIT, "notices": [], "incomplete": False},
                       {"version": 1, "checkedAt": 1797500000000, "source": "https://untrusted.example", "notices": [], "incomplete": False}]:
            fetch = Mock(side_effect=TimeoutError)
            with self.assertRaises(TimeoutError):
                upbit_dates(fetch, source, 1797500000)
            self.assertEqual(fetch.call_count, 2)

    def test_one_failed_official_article_keeps_other_dates_and_retries_the_next_minute(self):
        def fetch(url):
            if "/123?" in url:
                raise TimeoutError()
            if "/124?" in url:
                return {"data": {"title": "예시(AAA) 신규 거래지원 안내 (BTC 마켓)",
                    "first_listed_at": "2026-12-17T10:00:00+09:00",
                    "body": "오늘 (12/17) 예시(AAA)가 업비트 BTC 마켓에 추가됩니다."}}
            return {"data": {"notices": [{"id": id_, "title": "예시(AAA) 신규 거래지원 안내 (BTC 마켓)",
                                         "listed_at": "2026-12-17T10:00:00+09:00"} for id_ in [123, 124]]}}
        result = upbit_dates(fetch)
        self.assertTrue(result.incomplete)
        self.assertEqual(result["AAA/BTC"]["date"], "2026-12-17")
        with patch("spot_listing_notices.upbit_dates", return_value=result):
            state, dates, _, _ = collect_listing_notices(lambda _: {}, lambda _: "", {}, 1797500000)
        self.assertEqual(state["upbit"]["error"], "partial_upbit_notices")
        self.assertIn("AAA/BTC", dates["upbit"])

    def test_reviewed_recent_multi_asset_btc_dates_survive_official_feed_outages(self):
        def fail(_):
            raise TimeoutError()
        _, dates, _, _ = collect_listing_notices(fail, fail, {}, 1797500000)
        for symbol, day in [("AEON", "2026-12-17"), ("COOKIE", "2026-12-17"), ("BANK", "2026-12-15"), ("ZEST", "2026-12-15")]:
            self.assertEqual(dates["upbit"][symbol + "/BTC"]["date"], day)

    def test_upbit_dates_refresh_after_five_minutes_and_failed_reads_retry_after_one_minute(self):
        now = 1797500000
        old = {"upbit": {"checkedAt": now - 301, "items": {"OLD/BTC": {"date": "2026-12-09"}}}}
        fresh = {"NEW/BTC": {"date": "2026-12-17", "url": "https://www.upbit.com/service_center/notice?id=6908"}}
        with patch("spot_listing_notices.upbit_dates", return_value=fresh) as load:
            state, dates, _, _ = collect_listing_notices(lambda _: {}, lambda _: "", old, now)
            load.assert_called_once()
            self.assertEqual(dates["upbit"]["NEW/BTC"]["date"], "2026-12-17")
            self.assertIn("OLD/BTC", dates["upbit"])
            load.reset_mock()
            collect_listing_notices(lambda _: {}, lambda _: "", state, now + 299)
            load.assert_not_called()
        with patch("spot_listing_notices.upbit_dates", side_effect=TimeoutError):
            state, dates, _, _ = collect_listing_notices(lambda _: {}, lambda _: "", state, now + 301)
            self.assertIn("NEW/BTC", dates["upbit"])
            self.assertEqual(state["upbit"]["error"], "TimeoutError")
        with patch("spot_listing_notices.upbit_dates", return_value=fresh) as load:
            collect_listing_notices(lambda _: {}, lambda _: "", state, now + 360)
            load.assert_not_called()
            recovered, _, _, _ = collect_listing_notices(lambda _: {}, lambda _: "", state, now + 362)
            load.assert_called_once()
            self.assertNotIn("error", recovered["upbit"])

    def test_binance_html_json_and_quote_specific_trading_dates(self):
        article = {'code': 'a' * 32, 'body': '<p>Deposits for AAA/USDT open at 2026-11-01 10:00 (UTC).</p>'
                   '<p>Binance will list AAA and open trading for AAA/BTC and AAA/USDT at 2026-11-02 18:00 (UTC).</p>'}
        result = parse_binance_listing(article)
        self.assertEqual(set(result), {'AAA/USDT'})
        self.assertEqual(result['AAA/USDT']['date'], '2026-11-03')
        article['body'] = json.dumps({'child': [{'node': 'text', 'text':
            'Binance will open trading on the following spot trading pairs at 2026-11-02 08:00 (UTC):'},
            {'node': 'text', 'text': 'New Spot Trading Pairs: AAA/USDT, BBB/USDC'}]})
        self.assertEqual(set(parse_binance_listing(article)), {'AAA/USDT'})
        article['body'] = '<p>Users can start depositing AAA/USDT at 2026-11-01 10:00 (UTC) in preparation for trading.</p>'
        self.assertEqual(parse_binance_listing(article), {})
        article['body'] = '<p>We will start BTC/USDT、ETH/USDT trading at 12pm. Aug 17, 2017 (Thursday) Beijing Time.</p>'
        article['code'] = '115001094331'
        self.assertEqual(parse_binance_listing(article)['BTC/USDT']['at'], 1502942400)
        article['body'] = '<p>Binance will open trading for AAA/USDT at 2021/03/18 12:00 PM (UTC).</p>'
        self.assertEqual(parse_binance_listing(article)['AAA/USDT']['at'], 1616068800)
        article['body'] = '<p>Binance will enable Trading Bots for AAA/USDT at 2026-11-02 18:00 (UTC).</p>'
        self.assertEqual(parse_binance_listing(article), {})

    def test_binance_resume_date_and_list_boundaries(self):
        article = {'code': 'b' * 32, 'body': json.dumps({'child': [
            {'node': 'text', 'text': 'The new trading start time for AAA will be 2026-11-04 10:00 (UTC).'},
            {'node': 'text', 'text': 'AAA Listing'},
            {'tag': 'ul', 'child': [
                {'tag': 'li', 'child': [{'node': 'text', 'text': 'New Spot Trading Pairs: AAA/USDT'}]},
                {'tag': 'li', 'child': [{'node': 'text', 'text': 'Withdrawals will open at 2026-11-05 10:00 (UTC).'}]},
                {'tag': 'li', 'child': [{'node': 'text', 'text': 'Users can deposit now.'}]}]},
            {'node': 'text', 'text': 'Binance will list AAA/USDT and open trading at 2026-11-01 10:00 (UTC).'}]})}
        self.assertEqual(parse_binance_listing(article)['AAA/USDT']['date'], '2026-11-04')

    def test_binance_airdrop_explicit_base_and_quote_list(self):
        article = {'code': 'c' * 32, 'body': '<p>Binance will then list MITO at 2025-08-29 15:30 (UTC) '
                   'and open trading against USDT, USDC, BNB, FDUSD, and TRY pairs. '
                   'Users can start depositing MITO at 2025-08-29 11:30 (UTC).</p>'}
        self.assertEqual(set(parse_binance_listing(article)), {'MITO/USDT'})
        self.assertEqual(parse_binance_listing(article)['MITO/USDT']['date'], '2025-08-30')
        article['body'] = article['body'].replace('USDT, ', '')
        self.assertEqual(parse_binance_listing(article), {})

    def test_archive_rejects_wrong_source_pair_date_and_invalid_structure(self):
        good = {'date': '2026-01-01', 'at': 1767225600, 'url': 'https://www.binance.com/en/support/announcement/detail/' + 'a' * 32}
        payload = {'items': {'binance': {'AAA/USDT': good, 'BBB/USDC': good,
                   'CCC/USDT': {**good, 'url': 'https://example.com'},
                   'DDD/USDT': {**good, 'date': '2026-01-02'},
                   'EEE/USDT': {**good, 'at': True}, 'FFF/USDT': {**good, 'at': 9999999999}}}}
        with patch('spot_listing_notices.Path.read_text', return_value=json.dumps(payload)):
            self.assertEqual(set(archived_global_dates()['binance']), {'AAA/USDT'})
        for payload in [[], {'items': []}, {'items': {'binance': []}}]:
            with patch('spot_listing_notices.Path.read_text', return_value=json.dumps(payload)):
                self.assertEqual(archived_global_dates()['binance'], {})

    def test_checked_in_global_archive_passes_source_and_timestamp_validation(self):
        raw = json.loads(Path(__file__).with_name('spot-listing-history.json').read_text(encoding='utf-8'))['items']
        self.assertEqual(archived_global_dates(), raw)
        self.assertGreater(len(raw['binance']), 100)
        self.assertGreater(len(raw['coinbase']), 100)

    def test_corrected_notice_overrides_same_source_withdrawal_date_in_cache(self):
        now = 1794320000
        corrected = {'date': '2026-11-01', 'url': 'https://www.binance.com/en/support/announcement/detail/' + 'a' * 32}
        previous = {'binance': {'checkedAt': now - 1, 'items': {'AAA/USDT': {**corrected, 'date': '2026-11-02'}}}}
        def unavailable(_):
            raise TimeoutError()
        with patch('spot_listing_notices.archived_global_dates', return_value={'binance': {'AAA/USDT': corrected}}):
            _, dates, _, _ = collect_listing_notices(unavailable, unavailable, previous, now)
        self.assertEqual(dates['binance']['AAA/USDT']['date'], '2026-11-01')
        previous['binance']['checkedAt'] = 0
        with patch('spot_listing_notices.binance_dates', return_value={'AAA/USDT': corrected}):
            state, _, _, _ = collect_listing_notices(unavailable, unavailable, previous, now)
        self.assertEqual(state['binance']['items']['AAA/USDT']['date'], '2026-11-01')

    def test_coinbase_multiple_markets_uses_limit_only_not_created_or_resolved(self):
        incident = {'id': 'a' * 12, 'name': 'AAA-USD & BBB-USD Markets Open', 'created_at': '2026-01-01T00:00:00Z',
                    'incident_updates': [
                        {'body': 'Our AAA-USD and BBB-USD trading pairs are in full-trading mode.', 'display_at': '2026-11-03T01:00:00Z'},
                        {'body': 'AAA-USD and BBB-USD trading pairs will now enter limit-only mode.', 'display_at': '2026-11-02T17:00:00Z'},
                        {'body': 'AAA-USD is now in post-only mode.', 'display_at': '2026-11-01T10:00:00Z'}]}
        result = parse_coinbase_listing(incident)
        self.assertEqual(set(result), {'AAA/USD', 'BBB/USD'})
        self.assertEqual(result['AAA/USD']['date'], '2026-11-03')
        incident['name'] = 'AAA & BBB Markets Open'
        self.assertEqual(set(parse_coinbase_listing(incident)), {'AAA/USD', 'BBB/USD'})
        incident['incident_updates'] = incident['incident_updates'][1:]
        self.assertEqual(set(parse_coinbase_listing(incident)), {'AAA/USD', 'BBB/USD'})
        incident['incident_updates'] = incident['incident_updates'][1:]
        self.assertEqual(parse_coinbase_listing(incident), {})
        incident['incident_updates'] = [{'body': 'Our AAA-USD pair is now in full-trading mode.', 'display_at': '2026-11-03T01:00:00Z'}]
        result = parse_coinbase_listing(incident)['AAA/USD']
        self.assertEqual(result['date'], '2026-11-03')
        self.assertEqual(result['basis'], 'trading_confirmation')

    def test_bybit_listing_does_not_use_deposit_date(self):
        lines = NoticeBlocks("<p>New Spot Trading Pairs: KOR/USDT</p>"
                             "<p>KOR Deposits: Nov 3, 2026, 10:00AM UTC</p>"
                             "<p>KOR Listing: Nov 4, 2026, 4:00PM UTC</p>").blocks
        title = "Bybit to List KOR Protocol (KOR) on Spot"
        self.assertEqual(parse_bybit_listing(title, lines, "source")["KOR/USDT"]["date"], "2026-11-05")
        self.assertEqual(parse_bybit_listing(title, lines[:-1], "source"), {})
        self.assertEqual(parse_bybit_listing(title, [line.replace("KOR/USDT", "KOR/USDC") for line in lines], "source"), {})

    def test_bybit_delisting_uses_only_the_list_under_spot_deadline(self):
        lines = ["We will delist the following Spot trading pairs on Nov 16, 2026, 8:00AM UTC:",
                 "MANAUSDC, ABCUSDT, DEF/USDT", "Important notes", "BTCUSDT"]
        title = "Bybit to Delist 3 Trading Pair(s) on Nov 16, 2026"
        now = int(datetime(2026, 11, 11, tzinfo=timezone.utc).timestamp())
        results = parse_bybit_delisting(title, lines, "source", now)
        self.assertEqual(set(results), {"ABC/USDT", "DEF/USDT"})
        self.assertEqual(parse_bybit_delisting(title, lines, "source", results["ABC/USDT"]["at"]), {})
        self.assertEqual(parse_bybit_delisting("Bybit to Delist Futures", ["Perpetual contracts", *lines[1:]], "source", now), {})

    def test_domestic_notices_use_trading_date_and_quote(self):
        body = "<tr><td>예시(AAA)</td><td>BTC, USDT</td><td>Ethereum</td><td>12월 31일 18시</td><td>1월 1일 15시 예정</td></tr>"
        upbit = parse_upbit_listing(body, datetime(2026, 12, 31), "source")
        self.assertEqual(set(upbit), {"AAA/BTC", "AAA/USDT"})
        self.assertEqual(upbit["AAA/BTC"]["date"], "2027-01-01")
        bithumb = parse_bithumb_listing(
            "<p>[ 예시(AAA) 거래지원 ]</p><li>입금/출금 개시 시점 : 2026.11.09</li>"
            "<li>거래 개시 시점 : 2026.11.10(화) 오후 4:00 예정</li>", "source"
        )
        self.assertEqual(bithumb["AAA/KRW"]["date"], "2026-11-10")

    def test_bitget_st_is_not_a_scheduled_delisting(self):
        def product(base, label, quote="USDT"):
            return {"bs": base, "ps": quote, "cd": base + quote, "nl": label, "st": 2}
        version = "a" * 32
        payload = {"code": "00000", "data": {"md5Value": version, "items": [
            {"businessLine": 2, "symbolDTOList": [product("FUT", 3)]},
            {"businessLine": 1, "symbolDTOList": [product("BTC", 0), product("AAA", 3),
                                                   product("BBB", 4), product("CCC", 3, "USDC")]},
        ]}}
        self.assertEqual(bitget_special_treatment(lambda url: payload, {}), ({"AAA/USDT": True}, version))
        def unchanged(url):
            self.assertEqual(url, BITGET_LABELS + version)
            return {"code": "00000", "data": {"md5Value": version}}
        self.assertEqual(bitget_special_treatment(unchanged, {"version": version, "items": {"AAA/USDT": True}}),
                         ({"AAA/USDT": True}, version))
        now = 1794320000
        data = [{"baseCoin": symbol, "quoteCoin": quote, "symbol": symbol + quote, "status": "online", "offTime": end}
                for symbol, quote, end in [("AAA", "USDT", "1794564000000"), ("BBB", "USDC", "1794564000000"),
                                           ("CCC", "USDT", "1794124000000"), ("DDD", "USDT", "")]]
        self.assertEqual(bitget_ends(lambda url: {"code": "00000", "data": data}, now),
                         {"AAA/USDT": {"at": 1794564000, "url": BITGET_SYMBOLS}})

    def test_failed_refresh_keeps_dates_and_drops_expired_risk(self):
        now = 1794320000
        previous = {
            "upbit": {"items": {"AAA/KRW": {"date": "2026-10-01"}}},
            "bybit_end": {"items": {"AAA/USDT": {"at": now - 1}, "BBB/USDT": {"at": now + 1}}},
            "bitget_st": {"confirmedAt": now - 3601, "items": {"AAA/USDT": True}},
        }
        def unavailable(_url):
            raise TimeoutError()
        state, dates, ends, st = collect_listing_notices(unavailable, unavailable, previous, now)
        self.assertEqual(state["upbit"]["error"], "TimeoutError")
        self.assertEqual(dates["upbit"]["AAA/KRW"]["date"], "2026-10-01")
        self.assertEqual(dates["upbit"]["HYPE/KRW"]["date"], "2026-11-10")
        self.assertNotIn("REZ/KRW", dates["upbit"])
        self.assertEqual(list(ends["bybit"]), ["BBB/USDT"])
        self.assertEqual(st, {})

    def test_upbit_secondary_official_endpoint(self):
        title = "예시(AAA) 신규 거래지원 안내 (KRW 마켓)"
        body = "<tr><td>예시(AAA)</td><td>KRW</td><td>Base</td><td>12월 1일 10시</td><td>12월 1일 13시</td></tr>"
        def fetch(url):
            if url.startswith(UPBIT):
                raise PermissionError("403")
            self.assertTrue(url.startswith(UPBIT_BACKUP))
            data = {"body": body} if "/123?" in url else {"notices": [
                {"id": 123, "title": title, "listed_at": "2025-12-01T09:00:00+09:00"}
            ]}
            return {"data": data}
        self.assertEqual(upbit_dates(fetch)["AAA/KRW"]["date"], "2025-12-01")

    def test_upbit_combined_listing_event_is_included_once_from_all_category(self):
        details = []
        def fetch(url):
            if '/1686?' in url:
                details.append(url)
                return {'data': {'title': '유벤투스(JUV), 파리 생제르맹(PSG) BTC 마켓 오픈 이벤트',
                                 'first_listed_at': '2020-12-21T17:43:37+09:00', 'listed_at': '2021-01-04T14:00:00+09:00',
                                 'body': '오늘 (12/21) 유벤투스(JUV), 파리생제르맹(PSG)이 업비트 BTC 마켓에 추가됩니다.'}}
            if 'category=all' in url:
                return {'data': {'notices': [{'id': 1686, 'title': '유벤투스(JUV), 파리 생제르맹(PSG) BTC 마켓 오픈 이벤트',
                                             'listed_at': '2021-01-04T14:00:00+09:00'}]}}
            return {'data': {'notices': [{'id': 1, 'title': '일반 거래 안내', 'listed_at': '2020-12-21T10:00:00+09:00'}]}}
        result = upbit_dates(fetch)
        self.assertEqual(set(result), {'JUV/BTC', 'PSG/BTC'})
        self.assertEqual(result['JUV/BTC']['date'], '2020-12-21')
        self.assertEqual(len(details), 1)


if __name__ == "__main__":
    unittest.main()
