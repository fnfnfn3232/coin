"""One-time official listing history backfill; not run on page loads or normal refreshes."""
import argparse
import hashlib
import json
import math
import re
import tempfile
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path

from spot_listing_notices import BINANCE_CMS, parse_binance_listing, parse_coinbase_listing


class HistoryProps(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.props = {}
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get('data-react-class') == 'HistoryIndex':
            self.props = json.loads(attrs['data-react-props'])


def incidents(value):
    if isinstance(value, dict):
        if re.fullmatch(r'[a-z0-9]{12}', str(value.get('code') or '')) and value.get('name'):
            yield value
        for item in value.values():
            yield from incidents(item)
    elif isinstance(value, list):
        for item in value:
            yield from incidents(item)


def run(cache, output, binance_origin, exchange='all', cached_only=False, title_pattern=None):
    cache.mkdir(parents=True, exist_ok=True)
    lock, next_call = threading.Lock(), [0.0]

    def read(url, raw=False):
        path = cache / (hashlib.sha256(url.encode()).hexdigest() + ('.html' if raw else '.json'))
        if path.exists():
            text = path.read_text(encoding='utf-8')
            return text if raw else json.loads(text)
        if cached_only:
            raise FileNotFoundError('not_cached')
        for attempt in range(3):
            try:
                with lock:
                    delay = next_call[0] - time.monotonic()
                    if delay > 0:
                        time.sleep(delay)
                    next_call[0] = time.monotonic() + 1
                request_url = url.replace('https://www.binance.com/', binance_origin + '/')
                request = urllib.request.Request(request_url, headers={'User-Agent': 'Mozilla/5.0 ListingHistoryVerification'})
                with urllib.request.urlopen(request, timeout=25) as response:
                    text = response.read().decode('utf-8')
                value = text if raw else json.loads(text)
                path.write_text(text, encoding='utf-8')
                return value
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(attempt + 1)

    current = {'binance': set(), 'coinbase': set()}
    current['binance'] = {f"{row['baseAsset']}/USDT" for row in read('https://api.binance.com/api/v3/exchangeInfo')['symbols']
                          if row.get('status') == 'TRADING' and row.get('quoteAsset') == 'USDT' and row.get('isSpotTradingAllowed')}
    current['coinbase'] = {row['id'].replace('-', '/') for row in read('https://api.exchange.coinbase.com/products')
                           if row.get('quote_currency') == 'USD' and row.get('status') == 'online' and not row.get('trading_disabled')}
    result, failures = {'binance': {}, 'coinbase': {}}, []

    def merge(exchange, entries):
        for pair, entry in entries.items():
            if pair in current[exchange] and 0 < entry['at'] <= time.time():
                if entry['date'] >= result[exchange].get(pair, {}).get('date', ''):
                    result[exchange][pair] = entry

    first = read(f'{BINANCE_CMS}/catalog/list/query?catalogId=48&pageNo=1&pageSize=50')['data']
    articles = first['articles']
    with ThreadPoolExecutor(max_workers=4) as pool:
        pages = pool.map(lambda page: read(f'{BINANCE_CMS}/catalog/list/query?catalogId=48&pageNo={page}&pageSize=50')['data']['articles'],
                         range(2, math.ceil(first['total'] / 50) + 1))
        for page in pages:
            articles.extend(page)
    eligible = [item for item in articles if re.search(r'\b(?:lists?|listing|spot|trading|USDT market|HODLer Airdrops|Launchpool|Launchpad)\b', item.get('title', ''), re.I)
                and not re.search(r'\b(?:futures|margin|options|convert|loan|collateral|stock|bstocks)\b', item.get('title', ''), re.I)]
    bases = {pair.split('/')[0] for pair in current['binance']}
    eligible = [item for item in eligible if set(re.findall(r'\b[A-Z0-9]+\b', item['title'])) & bases
                or 'USDT' in item['title'] or 'Trading Pairs' in item['title']]
    if exchange == 'coinbase':
        eligible = []
    if title_pattern:
        eligible = [item for item in eligible if re.search(title_pattern, item['title'], re.I)]
    print(f'Binance: {len(articles)} official notices, {len(eligible)} spot candidates', flush=True)

    def binance(item):
        try:
            article = read(f"{BINANCE_CMS}/detail/query?articleCode={item['code']}")['data']
            if str(article.get('code') or '') != str(item['code']):
                raise ValueError('binance_listing_identity_mismatch')
            return parse_binance_listing({**article, 'code': item['code']})
        except Exception as error:
            failures.append({'exchange': 'binance', 'code': item['code'], 'error': str(error)})
            return {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for index, entries in enumerate(pool.map(binance, eligible)):
            merge('binance', entries)
            if index % 100 == 0:
                print(f'Binance {index}/{len(eligible)}: {len(result["binance"])} current pairs', flush=True)

    codes = {}
    for page in (range(1, 41) if exchange != 'binance' else []):
        props = HistoryProps(read(f'https://status.exchange.coinbase.com/history?page={page}', raw=True)).props
        for item in incidents(props):
            if re.search(r'\bMarkets? Open\b', item['name'], re.I):
                codes[item['code']] = item
        if page % 10 == 0:
            print(f'Coinbase history {page}/40: {len(codes)} market-open records', flush=True)

    def coinbase(code):
        try:
            return parse_coinbase_listing(read(f'https://status.exchange.coinbase.com/api/v2/incidents/{code}.json')['incident'])
        except Exception:
            failures.append({'exchange': 'coinbase', 'code': code})
            return {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for entries in pool.map(coinbase, codes):
            merge('coinbase', entries)
    existing = json.loads(output.read_text(encoding='utf-8')).get('items', {}) if output.exists() else {}
    for exchange, entries in existing.items():
        for pair, entry in entries.items():
            fresh = result.get(exchange, {}).get(pair, {})
            if entry['date'] > fresh.get('date', '') and entry.get('url') != fresh.get('url'):
                result.setdefault(exchange, {})[pair] = entry
    output.write_text(json.dumps({'version': 1, 'source': 'official_exchange_notices', 'items': {
        exchange: dict(sorted(entries.items())) for exchange, entries in result.items()}}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (cache / ('failures-cached.json' if cached_only else 'failures.json')).write_text(json.dumps(failures, indent=2), encoding='utf-8')
    print(json.dumps({exchange: {'listed': len(current[exchange]), 'dated': len(entries),
                                'missing': sorted(current[exchange] - entries.keys())} for exchange, entries in result.items()}), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, default=Path(tempfile.gettempdir()) / 'coin-listing-history')
    parser.add_argument('--output', type=Path, default=Path(__file__).with_name('spot-listing-history.json'))
    parser.add_argument('--binance-origin', choices=('https://www.binance.com', 'https://www.binance.info'),
                        default='https://www.binance.com')
    parser.add_argument('--exchange', choices=('all', 'binance', 'coinbase'), default='all')
    parser.add_argument('--cached-only', action='store_true')
    parser.add_argument('--title-pattern', help='Limit a targeted Binance backfill to matching announcement titles')
    args = parser.parse_args()
    run(args.cache, args.output, args.binance_origin, args.exchange, args.cached_only, args.title_pattern)
