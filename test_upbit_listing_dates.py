import unittest
from datetime import datetime

from upbit_listing_dates import KST, archived_upbit_dates, parse_upbit_listing, start_time, title_pairs

URL = "https://www.upbit.com/service_center/notice?id=123"
PUBLISHED = datetime(2026, 12, 2, 13, 30, tzinfo=KST)


class UpbitListingDateTests(unittest.TestCase):
    def test_four_and_five_column_tables_are_pair_specific(self):
        for header, row in [
            ("<th>디지털 자산</th><th>마켓</th><th>네트워크</th><th>거래지원 개시 시점</th>",
             "<td>예시(AAA)</td><td>KRW</td><td>Ethereum</td><td>12월 2일 16시 예정</td>"),
            ("<th>디지털 자산</th><th>마켓</th><th>네트워크</th><th>입출금 개시 시점</th><th>거래지원 개시 시점</th>",
             "<td>예시(AAA)</td><td>BTC, USDT</td><td>Ethereum</td><td>12월 2일 14시</td><td>12월 3일 16시 예정</td>")]:
            result = parse_upbit_listing(f"<table><tr>{header}</tr><tr>{row}</tr></table>", PUBLISHED, URL)
            self.assertEqual(set(result), {'AAA/KRW'} if '입출금' not in header else {'AAA/BTC', 'AAA/USDT'})
            self.assertEqual(next(iter(result.values()))['date'], '2026-12-02' if '입출금' not in header else '2026-12-03')

    def test_latest_update_overrides_only_the_named_asset(self):
        body = "## BBB 거래지원 개시 시점 변경 안내\n- 기존 거래지원 개시 시점 : 2026-12-02 16:00 KST\n- 변경된 거래지원 개시 시점 : 2026-12-03 22:00 KST\n\n<table>"
        for symbol in ['AAA', 'BBB']:
            body += f'<tr><td>예시({symbol})</td><td>BTC</td><td>Ethereum</td><td>12월 2일 16시 예정</td></tr>'
        result = parse_upbit_listing(body + '</table>', PUBLISHED, URL)
        self.assertEqual(result['AAA/BTC']['date'], '2026-12-02')
        self.assertEqual(result['BBB/BTC']['date'], '2026-12-03')

    def test_rowspan_and_source_dates_do_not_cross_markets(self):
        body = '<table><tr><th>디지털 자산</th><th>마켓</th><th>네트워크</th><th>거래지원 개시 시점</th></tr>'
        body += '<tr><td rowspan="2">예시(AAA)</td><td>KRW</td><td>Ethereum</td><td>12월 2일 17시</td></tr>'
        body += '<tr><td>BTC</td><td>Ethereum</td><td>12월 3일 18시</td></tr></table>'
        result = parse_upbit_listing(body, PUBLISHED, URL)
        self.assertEqual(result['AAA/KRW']['date'], '2026-12-02')
        self.assertEqual(result['AAA/BTC']['date'], '2026-12-03')

    def test_legacy_explicit_and_relative_start_dates(self):
        body = '- BTC 마켓 : AAA, BBB\n- 입금 개시 시점 : 2026-12-02 14:00\n1) 거래지원 개시 시점 : 2026-12-03 16:00 예정'
        result = parse_upbit_listing(body, PUBLISHED, URL)
        self.assertEqual(set(result), {'AAA/BTC', 'BBB/BTC'})
        self.assertEqual(result['AAA/BTC']['date'], '2026-12-03')
        self.assertEqual(parse_upbit_listing('금일 업비트에 아래 신규 디지털 자산이 추가됩니다.\n- BTC 마켓 : AAA', PUBLISHED, URL)['AAA/BTC'],
                         {'date': '2026-12-02', 'url': URL})
        self.assertEqual(parse_upbit_listing('입금 개시 시점 : 2026-12-02 14:00', PUBLISHED, URL, 'BTC 마켓 디지털 자산 추가 (AAA)'), {})
        self.assertEqual(parse_upbit_listing('거래지원은 추후 공지합니다.', PUBLISHED, URL, 'BTC 마켓 디지털 자산 추가 (AAA)'), {})

    def test_title_quotes_and_year_precision(self):
        self.assertEqual(title_pairs('KRW, BTC 마켓 디지털 자산 추가 (AAA)'), {'AAA/KRW', 'AAA/BTC'})
        self.assertEqual(title_pairs('예시(AAA) 신규 거래지원 안내 (BTC, USDT 마켓)'), {'AAA/BTC', 'AAA/USDT'})
        self.assertEqual(start_time('1월 1일 15시 예정', datetime(2026, 12, 31, tzinfo=KST))['date'], '2027-01-01')
        self.assertIsNone(start_time('12월 32일 15시', PUBLISHED))
        self.assertIsNone(start_time('12월 3일 추후 안내', PUBLISHED))
        self.assertIsNone(start_time('2024-12-03 16:00', PUBLISHED))

    def test_quote_columns_and_secondary_time_table(self):
        body = '<table><tr><th>디지털 자산</th><th>마켓</th><th>네트워크</th><th>입금 개시 시점</th><th>KRW 마켓 거래지원 개시 시점</th><th>BTC 마켓 거래지원 개시 시점</th></tr>'
        body += '<tr><td>AAA</td><td>KRW, BTC</td><td>ETH</td><td>12월 2일 14시</td><td>12월 2일 20시</td><td>12월 3일 21시</td></tr></table>'
        result = parse_upbit_listing(body, PUBLISHED, URL)
        self.assertEqual(result['AAA/KRW']['date'], '2026-12-02')
        self.assertEqual(result['AAA/BTC']['date'], '2026-12-03')
        body = body[:body.index('<tr><td>')] + '<tr><td>AAA</td><td>KRW, BTC</td><td>ETH</td><td>추후</td><td>하단 참고</td><td>하단 참고</td></tr></table>'
        body += '<table><tr><th>마켓</th><th>거래지원 개시 시점</th></tr><tr><td>KRW 마켓</td><td>12월 2일 20시</td></tr><tr><td>BTC 마켓</td><td>12월 3일 21시</td></tr></table>'
        self.assertEqual(parse_upbit_listing(body, PUBLISHED, URL), result)

    def test_named_starts_do_not_cross_assets_or_quotes(self):
        body = '- KRW 마켓 : SHIB\n- BTC 마켓 : GAL\n> **1) SHIB 거래지원 개시 시점 : 2026-12-02 16:00 예정**\n> **2) GAL 거래지원 개시 시점 : 2026-12-03 17:00 예정**'
        result = parse_upbit_listing(body, PUBLISHED, URL)
        self.assertEqual(set(result), {'SHIB/KRW', 'GAL/BTC'})
        self.assertEqual(result['GAL/BTC']['date'], '2026-12-03')
        body = '1) 거래지원 개시 시점\n. ALT(BTC 마켓) : 2026-12-02 16:00 KST 예정\n. PYTH(KRW, BTC 마켓) : 2026-12-03 18:00 KST 예정\n2) 매수 제한'
        result = parse_upbit_listing(body, PUBLISHED, URL, 'KRW, BTC 마켓 디지털 자산 추가 (ALT, PYTH)')
        self.assertEqual(set(result), {'ALT/BTC', 'PYTH/KRW', 'PYTH/BTC'})
        self.assertEqual(result['PYTH/KRW']['date'], '2026-12-03')

    def test_multiple_symbols_names_and_time_windows(self):
        for asset, title, bases in [
            ('AAA, BBB', '', {'AAA', 'BBB'}),
            ('AAA(예시), BBB(다른예시)', '', {'AAA', 'BBB'}),
            ('브렛(Brett)', '브렛(BRETT), 페페(PEPE) 신규 거래지원 안내 (USDT 마켓)', {'BRETT'})]:
            body = f'<table><tr><td>{asset}</td><td>USDT</td><td>ETH</td><td>12월 2일 17시 ~ 18시 예정</td></tr></table>'
            result = parse_upbit_listing(body, PUBLISHED, URL, title)
            self.assertEqual(set(result), {base + '/USDT' for base in bases})
            self.assertTrue(all(value == {'date': '2026-12-02', 'url': URL} for value in result.values()))
        self.assertEqual(start_time('2026-12-03(목) 13:00:00', PUBLISHED)['date'], '2026-12-03')

    def test_notice_date_is_not_fabricated_as_trading_start(self):
        title = '원화 마켓 디지털 자산 추가 (도지코인 DOGE)'
        value = parse_upbit_listing('업비트 원화 마켓에 DOGE가 추가됩니다.', PUBLISHED, URL, title)['DOGE/KRW']
        self.assertEqual(value, {'date': '2026-12-02', 'url': URL, 'basis': 'announcement'})
        result = parse_upbit_listing('12월 3일 부로 업비트에 예시(AAA) 원화 마켓이 오픈되었습니다.', PUBLISHED, URL, '원화 마켓 신규 상장 (AAA)')
        self.assertEqual(result['AAA/KRW'], {'date': '2026-12-03', 'url': URL})

    def test_early_listings_use_only_the_declared_market_section(self):
        body = '업비트에 예시 원화 마켓이 오픈 되었습니다.\n[상장 마켓]\n예시(AAA/KRW)\n[거래수수료]\n0.05%\n다른 거래 설명 BBB/BTC'
        result = parse_upbit_listing(body, PUBLISHED, URL, '예시 원화 마켓 오픈')
        self.assertEqual(set(result), {'AAA/KRW'})
        self.assertEqual(result['AAA/KRW']['basis'], 'announcement')
        body = '[상장 예정 마켓]\nAAA/KRW\n[상장 예정 시간]\n12.3(목) 오후 3시\n[거래수수료]\n0.05%'
        result = parse_upbit_listing(body, PUBLISHED, URL)
        self.assertEqual(result['AAA/KRW']['date'], '2026-12-03')
        self.assertNotIn('basis', result['AAA/KRW'])

    def test_symbol_in_asset_section_and_combined_listing_event(self):
        body = '12월 2일 부로 비트렉스에서 거래 개시된 다음의 코인이 업비트의 BTC 마켓에 추가됩니다.\n[추가 코인]\nTrueUSD (트루USD TUSD)\n설명입니다.\n[대상 마켓]\nBTC 마켓'
        self.assertEqual(parse_upbit_listing(body, PUBLISHED, URL, 'BTC 마켓 코인 추가 (트루USD TrueUSD)')['TUSD/BTC']['date'], '2026-12-02')
        title = '유벤투스(JUV), 파리 생제르맹(PSG) BTC 마켓 오픈 이벤트 : 입금 이벤트 (당첨 안내)'
        body = '입금 이벤트 당첨 안내입니다.\n오늘 (12/2) 유벤투스(JUV), 파리생제르맹(PSG)이 업비트 BTC 마켓에 추가됩니다.'
        self.assertEqual(set(parse_upbit_listing(body, PUBLISHED, URL, title)), {'JUV/BTC', 'PSG/BTC'})

    def test_verified_predecessors_and_current_symbol_date_stay_distinct(self):
        entries = archived_upbit_dates()
        self.assertEqual(entries['REI/BTC']['date'], '2020-10-29')
        self.assertEqual(entries['REI/BTC']['originSymbol'], 'GXC')
        self.assertTrue(entries['REI/BTC']['migrationUrls'][0].endswith('id=2513'))
        self.assertEqual(entries['USDP/BTC']['date'], '2018-11-01')
        self.assertEqual(entries['LWP/BTC']['date'], '2020-08-27')
        self.assertEqual(entries['VAL/BTC']['basis'], 'symbol_start')
        self.assertEqual(entries['JUV/BTC']['date'], '2020-12-21')
        self.assertEqual(entries['TUSD/BTC']['date'], '2018-03-06')
        self.assertEqual(entries['MED/KRW']['date'], '2018-10-05')
        self.assertNotIn('MED/BTC', entries, 'a KRW-only rename must not create a BTC listing date')
        self.assertEqual(entries['TOKAMAK/KRW']['date'], '2020-08-25')
        self.assertEqual(entries['TOKAMAK/BTC']['date'], '2020-08-13')
        self.assertEqual(entries['POL/KRW']['originSymbol'], 'MATIC')

    def test_old_market_declarations_and_publication_only_precision(self):
        body = '오늘 업비트에 두 코인이 상장 되었습니다.\n- 거래 가능 마켓: AAA/BTC, AAA/KRW\n- 거래 가능 마켓: BBB/BTC'
        result = parse_upbit_listing(body, PUBLISHED, URL, '예시(AAA), 다른예시(BBB) 상장 안내')
        self.assertEqual(set(result), {'AAA/BTC', 'AAA/KRW', 'BBB/BTC'})
        body = '밀크(MLK) 원화마켓 거래지원을 개시합니다.\n어제 (12/1) MLK/BTC 거래 지원 후 가격을 참고합니다.'
        result = parse_upbit_listing(body, PUBLISHED, URL, '밀크(MLK) 원화마켓 오픈 이벤트 : 거래 이벤트')
        self.assertEqual(set(result), {'MLK/KRW'})
        self.assertEqual(result['MLK/KRW'], {'date': '2026-12-02', 'url': URL, 'basis': 'announcement'})

    def test_official_history_is_valid_and_pair_scoped(self):
        entries = archived_upbit_dates()
        self.assertGreater(len(entries), 800)
        self.assertEqual(entries['SHIB/KRW']['date'], '2023-01-18')
        self.assertEqual(entries['PYTH/KRW']['date'], '2024-02-27')
        self.assertNotEqual(entries.get('ALT/KRW', {}).get('url'), 'https://www.upbit.com/service_center/notice?id=4070')
        self.assertFalse('249/KRW' in entries)
        self.assertEqual(entries['SEI/KRW']['date'], '2023-08-16')
        self.assertEqual(entries['STRK/KRW']['date'], '2026-12-07')
        self.assertNotEqual(entries['STRK/BTC']['date'], entries['STRK/KRW']['date'])


if __name__ == '__main__':
    unittest.main()
