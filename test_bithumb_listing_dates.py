import unittest
from datetime import datetime

from bithumb_listing_dates import KST, MARKET_CATALOG, archived_bithumb_dates, market_starts
from spot_listing_notices import BITHUMB_NOTICES, bithumb_dates


def row(**values):
    return {"crncCd": "C0100", "coinSymbol": "TEST", "coinType": "C1234", "coinNameEn": "Test Coin", "canTrade": True,
            "sellOpenDate": "2026-12-02 16:00:00", "buyOpenDate": "2026-12-02 16:05:00", **values}


def payload(*rows):
    return {"status": 200, "data": {"coinsOnMarketList": {"C0100": list(rows)}}}


class BithumbListingDateTests(unittest.TestCase):
    def test_sell_open_is_trading_start_not_the_delayed_buy_open(self):
        entry = market_starts(payload(row()))['TEST/KRW']
        self.assertEqual(entry['date'], '2026-12-02')
        self.assertEqual(entry['at'], int(datetime(2026, 12, 2, 16, tzinfo=KST).timestamp()))
        self.assertEqual(entry['coinType'], 'C1234')
        self.assertEqual(entry['url'], MARKET_CATALOG)

    def test_sentinels_invalid_dates_and_non_krw_markets_are_not_listings(self):
        for values in [
            {'sellOpenDate': '1900-01-01 00:00:00', 'buyOpenDate': '1900-01-01 00:00:00'},
            {'sellOpenDate': '2026-02-30 00:00:00'}, {'buyOpenDate': '2026-12-02 15:59:59'},
            {'buyOpenDate': '2026-12-03 16:05:00'}, {'crncCd': 'C0101'},
            {'coinType': 'invalid'}, {'coinSymbol': 'TEST/KRW'}, {'canTrade': False},
        ]:
            with self.subTest(values=values):
                self.assertEqual(market_starts(payload(row(**values))), {})

    def test_reused_symbol_with_conflicting_id_is_not_guessed(self):
        self.assertEqual(market_starts(payload(row(), row(coinType='C5678'), row())), {})

    def test_catalog_failure_is_distinct_from_a_valid_old_catalog(self):
        for data in [{}, {'status': 503}, payload()]:
            with self.assertRaises(ValueError):
                market_starts(data)

    def test_notice_failure_does_not_discard_official_market_dates(self):
        def fetch(url):
            if url == MARKET_CATALOG:
                return payload(row())
            raise TimeoutError()
        self.assertEqual(bithumb_dates(fetch, lambda _: self.fail())['TEST/KRW']['date'], '2026-12-02')
        def recent(url):
            if url == MARKET_CATALOG:
                return payload(row())
            self.assertEqual(url, BITHUMB_NOTICES)
            return {'data': [{'categoryName1': '마켓 추가', 'title': '테스트(TEST) 원화 마켓 추가',
                              'pcUrl': 'https://feed.bithumb.com/notice/123'}]}
        def unavailable(_):
            raise PermissionError('403')
        self.assertEqual(bithumb_dates(recent, unavailable)['TEST/KRW']['date'], '2026-12-02')

    def test_matching_notice_replaces_catalog_link_without_losing_start_time(self):
        def fetch(url):
            if url == MARKET_CATALOG:
                return payload(row())
            return {'data': [{'categoryName1': '마켓 추가', 'title': '테스트(TEST) 원화 마켓 추가',
                              'pcUrl': 'https://feed.bithumb.com/notice/123'}]}
        entries = bithumb_dates(fetch, lambda _: '<p>[ 테스트(TEST) 거래지원 ]</p><p>거래 개시 시점 : 2026.12.02 오후 4시</p>')
        self.assertEqual(entries['TEST/KRW']['url'], 'https://feed.bithumb.com/notice/123')
        self.assertEqual(entries['TEST/KRW']['coinType'], 'C1234')
        self.assertIn('at', entries['TEST/KRW'])

    def test_history_retains_only_real_official_dates(self):
        entries = archived_bithumb_dates()
        self.assertGreater(len(entries), 200)
        self.assertEqual(entries['SOL/KRW']['date'], '2021-08-19')
        self.assertEqual(entries['HYPE/KRW']['date'], '2026-11-10')
        self.assertNotIn('BTC/KRW', entries, 'a 1900 sentinel must never become an initial listing date')


if __name__ == '__main__':
    unittest.main()
