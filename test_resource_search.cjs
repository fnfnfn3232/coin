const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const root = __dirname;
  const historyPasswordForTests = 'AdminHistoryPasswordForTests1';
  const historyRequests = [];
  let historyFixture = null;
  let historyGate = null;
  const html = fs.readFileSync(process.env.SEARCH_TEST_HTML || path.join(root, 'index.html'), 'utf8');
  for (const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new Function(script[1]);
  const snapshot = require('./test_market_fixture.cjs')();
  snapshot.spotListings = {
    binance: { 'BTC/USDT': { date: '2020-01-02', at: Date.UTC(2020, 0, 1, 16) / 1000,
      url: 'https://www.binance.com/en/support/announcement/detail/' + 'a'.repeat(32) } },
    coinbase: { 'BTC/USD': { date: '2021-01-03', at: Date.UTC(2021, 0, 2, 16) / 1000,
      url: 'https://status.exchange.coinbase.com/incidents/' + 'a'.repeat(12) } },
    upbit: Object.fromEntries([['BTC', '2017-10-24'], ['ETH', '2020-02-03'], ['SOL', '2019-03-04']].map(([symbol, date]) =>
      [`${symbol}/KRW`, { date, url: 'https://www.upbit.com/service_center/notice?id=123' }])),
  };
  for (const [symbol, date] of [['ETH', '2023-02-04'], ['SOL', '2018-04-05']]) snapshot.spotListings.binance[`${symbol}/USDT`] = {
    date, url: 'https://www.binance.com/en/support/announcement/detail/' + 'b'.repeat(32) };
  snapshot.futures.binance[0].onboardAt = Date.UTC(2022, 0, 1, 16);
  snapshot.futures.binance[1].onboardAt = Date.UTC(2021, 0, 1, 16);
  snapshot.futures.binance[2].onboardAt = Date.UTC(2022, 0, 2, 10);
  snapshot.futures.binance[3].onboardAt = Date.now() + 86400000;
  snapshot.futures.binance[4].onboardAt = 1600000000;
  const testRating = { slug: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', grade: 'A+', date: '2026-10-19', score: 95.26 };
  snapshot.apywaRatings = { evaluationDate: testRating.date, error: '' };
  for (const rows of Object.values(snapshot.boards)) {
    for (const row of rows) {
      delete row.apywaRating;
      if (row.symbol === 'BTC') row.apywaRating = { ...testRating };
    }
  }
  snapshot.scheduledDelistings = { ...snapshot.scheduledDelistings, upbit: {
    ...snapshot.scheduledDelistings?.upbit,
    BLAST: { deadline: '2030-10-26', expires: '2030-10-26', detail: 'Official trading termination', url: 'https://upbit.com/service_center/notice?id=81183086' },
    SOPH: { deadline: '2030-11-16', expires: '2030-11-16', detail: 'Official trading termination', url: 'https://upbit.com/service_center/notice?id=1383330097' },
  } };
  for (const row of snapshot.boards.upbit) {
    if (['BLAST', 'SOPH'].includes(row.symbol)) row.riskFlags = [{ type: 'warning', label: '유의', source: 'upbit_market_event' }];
  }
  const aiFixtures = [
    { symbol: 'AI', name: '젠신', koreanName: '젠신', englishName: 'Sleepless AI', pair: 'AI/USDT',
      circulatingSupply: 624562498, totalSupply: 1000000000, marketCapUsd: 12507073.5, priceUsd: 0.0201, capSource: 'binance_exact' },
    { symbol: 'AIGENSYN', name: 'Gensyn', englishName: 'Gensyn', pair: 'AIGENSYN/USDT',
      circulatingSupply: 1841937443, totalSupply: 10000000000, marketCapUsd: 36438146.7, priceUsd: 0.01978, capSource: 'binance_exact' },
  ];
  snapshot.boards.robinhood = snapshot.boards.coinbase.slice(0, 60).map(row => ({ ...row,
    exchange: 'robinhood', pair: `${row.symbol}/USD`, nativeCurrency: 'USD', priceUsd: 123.45,
    priceKrw: 123.45 * snapshot.fxUsdKrw, priceUpdatedAt: Math.floor(Date.now() / 1000),
    capSource: 'robinhood_verified_reference', marketReferenceExchange: 'coinbase', riskFlags: [],
  })).concat([{ symbol: 'UNPRICED', pair: 'UNPRICED/USD', name: 'Unpriced Test', englishName: 'Unpriced Test',
    exchange: 'robinhood', nativeCurrency: 'USD', priceUsd: null, priceKrw: null, marketCapUsd: null,
    marketCapKrw: null, sortCapUsd: null, riskFlags: [], capSource: 'robinhood_missing' }]);
  snapshot.stats.robinhood = { total: 61, withCap: 60 };
  snapshot.notes.robinhood = 'robinhood_us_spot';
  snapshot.boards.binance = snapshot.boards.binance.filter(row => !['AI', 'AIGENSYN'].includes(row.symbol)).concat(aiFixtures);
  snapshot.coinInfo.AI = { englishName: 'Sleepless AI', koreanName: '젠신', sources: { bithumb: { description: 'Wrong Gensyn text' } }, listings: { bithumb: { pair: 'AI/KRW' } } };
  const deriveSource = html.match(/      function recomputeDerivedFields\([\s\S]*?(?=      function normalizeKnownAssetIdentities)/)[0];
  const positive = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
  const derive = new Function('data', 'toPositiveNumber', 'computeCirculatingRatio', `${deriveSource}; return recomputeDerivedFields;`)(
    { fxUsdKrw: 1350 }, positive, (a, b) => a && b ? a / b : null);
  const authoritative = { priceUsd: 0.379, circulatingSupply: 190000000, marketCapUsd: 71947107.75,
    marketCapKrw: 71947107.75 * 1350, supplyIdentityVerified: true };
  derive(authoritative, { preferComputedCap: true });
  assert.equal(authoritative.marketCapUsd, 71947107.75, 'live prices never replace the authoritative spot market cap');
  const untrusted = { priceUsd: 0.379, circulatingSupply: 365386617983886, marketCapUsd: null, marketCapKrw: null };
  derive(untrusted, { preferComputedCap: true });
  assert.equal(untrusted.marketCapUsd, null, 'unverified supply cannot generate a fabricated market cap');
  const poisoned = { symbol: 'CT', name: 'CT', englishName: 'Concrete', contractId: 'CTUSDT', quoteAsset: 'USDT',
    priceUsd: 0.379, marketCapUsd: 138230000000000, marketCapKrw: 138230000000000 * 1350,
    circulatingSupply: 365386617983886, sortCapUsd: 138230000000000, nativeCurrency: 'USD' };
  snapshot.futures.binance.push({ ...poisoned, capSource: 'futures_underlying_coinbase' });
  snapshot.boards.coinbase.push({ ...poisoned, pair: 'CT/USD', capSource: 'coinbase_coingecko_market_cap' });
  const bybitFixture = Array.from({ length: 60 }, (_, index) => ({
    exchange: 'bybit', contractId: index === 0 ? 'BTCUSDT' : `TEST${index}USDT`,
    symbol: index === 0 ? 'BTC' : `TEST${index}`, name: index === 0 ? '비트코인' : `Test ${index}`,
    contractType: 'PERPETUAL', contractTypeLabel: '무기한', contractMarket: 'USDT-M',
    quoteAsset: 'USDT', marginAsset: 'USDT', exchangeStatus: 'Trading', symbolType: '',
    priceUsd: 100, priceKrw: 135000, marketCapUsd: 1000000 - index * 1000,
    marketCapKrw: (1000000 - index * 1000) * 1350, sortCapUsd: 1000000 - index * 1000,
  }));
  if (!process.env.BYBIT_LIVE_TEST) {
    for (const rows of [...Object.values(snapshot.boards), ...Object.values(snapshot.futures)]) {
      for (const row of rows) if (row.symbol === 'BTC' && row.exchange !== 'robinhood') { row.priceUsd = 100; row.priceKrw = 135000; }
    }
  }
  bybitFixture[58].contractId = '1000TEST58USDT';
  bybitFixture[58].rawUnderlyingSymbol = '1000TEST58';
  snapshot.boards.binance.push(...bybitFixture.slice(1, 59).map(row => ({ ...row, exchange: 'binance', pair: `${row.symbol}/USDT` })));
  bybitFixture.push(...[
    { quoteAsset: 'USDC' }, { marginAsset: 'BTC' }, { contractType: 'FUTURES' },
    { exchangeStatus: 'Closed' }, { isPreListing: true }, { symbolType: 'stock' },
  ].map((extra, index) => ({ ...bybitFixture[0], contractId: `INVALID${index}USDT`, ...extra })));
  snapshot.futures.bybit = [];
  snapshot.refreshIssues = { ...snapshot.refreshIssues, bybit_futures: 'fallback_previous_payload:HTTP Error 403: Forbidden' };
  const bybitInstruments = bybitFixture.map(row => ({
    symbol: row.contractId, baseCoin: row.rawUnderlyingSymbol || row.symbol, quoteCoin: row.quoteAsset, settleCoin: row.marginAsset,
    status: row.exchangeStatus, contractType: row.contractType === 'PERPETUAL' ? 'LinearPerpetual' : 'LinearFutures',
    isPreListing: !!row.isPreListing, symbolType: row.symbolType,
  }));
  const bybitCalls = [];
  let failBybitPage = false;
  const news = { query: '', items: [{ id: 'news-test', title: 'Bitcoin news', summary: 'Summary', publishAt: Date.now() }], total: 1, storedCount: 1, nextOffset: 1, hasMore: false };
  snapshot.news = news;
  const feeRow = (slug, name, total24h) => ({ slug, name, total24h, total7d: total24h * 7, total30d: total24h * 30, change1d: 1, url: `https://defillama.com/chain/${slug}`, logo: '' });
  const fees = {
    l1fees: { fetchedAt: Date.now(), rows: [feeRow('near', 'Near', 100), feeRow('bitcoin', 'Bitcoin', 200), feeRow('solana', 'Solana', 300), feeRow('bsc', 'BSC', 400)] },
    l2fees: { fetchedAt: Date.now(), rows: [feeRow('base', 'Base', 100), feeRow('arbitrum', 'Arbitrum', 200)] },
  };
  const calls = [];
  const legacySettings = {
    resourceOrder: ['l1fees', 'futures', 'audit', 'ranking', 'l2fees'],
    resourceLabels: { ranking: '디파이라마' },
  };
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep) || (!file.endsWith('data.js') && !fs.existsSync(file))) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.js') ? 'text/javascript' : 'application/json');
    res.end(file.endsWith('data.js') ? `window.BOARD_DATA = ${JSON.stringify(snapshot)};` : file.endsWith('index.html') ? html : fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH
    || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(settings => {
      if (!localStorage.getItem('fdv_screen_settings_v1')) {
        localStorage.setItem('fdv_screen_settings_v1', JSON.stringify(settings));
      }
    }, legacySettings);
    await page.addInitScript(() => {
      const nativeNow = Date.now;
      window.testTimeOffset = 0;
      Date.now = () => nativeNow() + window.testTimeOffset;
      const NativeWebSocket = window.WebSocket;
      const nativeInterval = window.setInterval;
      const nativeClear = window.clearInterval;
      window.bybitSockets = [];
      window.bybitIntervals = new Map();
      window.setInterval = (callback, delay, ...args) => {
        const id = nativeInterval(callback, delay, ...args);
        if (delay === 20000) window.bybitIntervals.set(id, callback);
        return id;
      };
      window.clearInterval = id => { window.bybitIntervals.delete(id); nativeClear(id); };
      function MockWebSocket(url) {
        if (!url.includes('stream.bybit.com')) return new NativeWebSocket(url);
        const socket = { url, readyState: 1, sent: [],
          send(message) { socket.sent.push(JSON.parse(message)); },
          close() { socket.readyState = 3; socket.onclose?.(); },
        };
        window.bybitSockets.push(socket);
        queueMicrotask(() => socket.onopen?.());
        return socket;
      }
      MockWebSocket.OPEN = NativeWebSocket.OPEN;
      window.WebSocket = MockWebSocket;
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const origin = process.env.BYBIT_LIVE_TEST ? 'https://fnfnfn3232.github.io' : `http://127.0.0.1:${server.address().port}`;
    await page.route('https://**/*', async route => {
      const url = new URL(route.request().url());
      if (process.env.BYBIT_LIVE_TEST && url.hostname === 'fnfnfn3232.github.io') {
        if (url.pathname.endsWith('data.js')) return route.fulfill({ body: `window.BOARD_DATA = ${JSON.stringify(snapshot)};`, contentType: 'text/javascript' });
        if (url.pathname === '/coin/' || url.pathname.endsWith('/index.html')) return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
        const file = path.resolve(root, '.' + url.pathname.replace(/^\/coin/, ''));
        return route.fulfill({ body: file.startsWith(root + path.sep) && fs.existsSync(file) ? fs.readFileSync(file) : '', contentType: url.pathname.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      }
      if (url.hostname === 'api.bybit.com') {
        if (process.env.BYBIT_LIVE_TEST) return route.continue();
        bybitCalls.push(url.pathname + url.search);
        assert.equal(route.request().headers().cookie, undefined, 'public API never receives login cookies');
        if (failBybitPage && url.searchParams.get('cursor') === 'page2') {
          return route.fulfill({ status: 503, body: 'unavailable', headers: { 'Access-Control-Allow-Origin': origin } });
        }
        const result = url.pathname.endsWith('instruments-info')
          ? url.searchParams.get('cursor') === 'page2'
            ? { list: bybitInstruments.slice(45), nextPageCursor: '' }
            : { list: bybitInstruments.slice(0, 45), nextPageCursor: 'page2' }
          : { list: bybitFixture.map(row => ({ symbol: row.contractId, lastPrice: row.contractId.startsWith('1000') ? '100000' : '100' })) };
        return route.fulfill({ json: { retCode: 0, result, time: Date.now() }, headers: { 'Access-Control-Allow-Origin': origin } });
      }
      if (url.hostname !== 'coin-board-auth.dlatl20000.workers.dev') return route.fulfill({ body: '' });
      calls.push(url.pathname + url.search);
      if (url.pathname === '/api/admin/refresh-history') {
        assert.equal(route.request().method(), 'POST');
        assert.equal(url.search, '', 'admin passwords never enter URLs');
        const body = route.request().postDataJSON();
        historyRequests.push(body);
        const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Cache-Control': 'no-store' };
        if (body.adminPassword !== historyPasswordForTests) return route.fulfill({ status: 401, json: { error: 'invalid_password' }, headers });
        if (historyGate) await historyGate;
        return route.fulfill({ json: historyFixture, headers });
      }
      let data = {};
      if (url.pathname === '/api/market-data') data = snapshot;
      else if (url.pathname === '/api/l1-fees') data = fees.l1fees;
      else if (url.pathname === '/api/l2-fees') data = fees.l2fees;
      else if (url.pathname === '/api/news') data = { ...news, query: url.searchParams.get('q') || '' };
      else if (url.pathname === '/api/session') data = { authenticated: true, role: 'admin' };
      else if (url.pathname === '/api/screen-settings') data = { settings: legacySettings };
      else if (url.pathname === '/api/board/posts') data = { posts: [] };
      else if (url.pathname === '/api/board/categories') data = { categories: [] };
      else if (url.pathname === '/api/live-prices') data = { boards: {}, futures: {} };
      return route.fulfill({ json: data, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } });
    });
    await page.goto(process.env.BYBIT_LIVE_TEST ? `${origin}/coin/` : origin);
    await page.waitForFunction(() => !document.body.classList.contains('locked'));
    const dates = await page.evaluate(() => ({
      binance: renderSpotListingDate({ pair: 'BTC/USDT' }, 'binance', false),
      coinbase: renderSpotListingDate({ pair: 'BTC/USD' }, 'coinbase', false),
      wrongQuote: renderSpotListingDate({ pair: 'BTC/USDC' }, 'binance', false),
      unknownFuture: renderBinanceFuturesListingDate({ onboardAt: Date.now() + 86400000 }),
      secondsFuture: renderBinanceFuturesListingDate({ onboardAt: 1600000000 }),
    }));
    assert.match(dates.binance, /datetime="2020-01-02"/);
    assert.match(dates.coinbase, /datetime="2021-01-03"/);
    for (const key of ['wrongQuote', 'unknownFuture', 'secondsFuture']) assert.match(dates[key], /미확인/);
    await page.locator('#marketToggleBtn').click();
    await page.waitForSelector('#tableBody .coin-mark');
    await page.locator('#searchInput').fill('Sleepless');
    assert.equal(await page.locator('#tableBody tr').count(), 1, 'AI is Sleepless AI, not the other exchange AI token');
    assert.match(await page.locator('#tableBody tr').textContent(), /Sleepless AI/);
    assert.doesNotMatch(await page.locator('#tableBody tr').textContent(), /젠신|100억개/);
    await page.locator('#searchInput').fill('AIGENSYN');
    assert.equal(await page.locator('#tableBody tr').count(), 1);
    assert.match(await page.locator('#tableBody tr').textContent(), /젠신/);
    const identityChecks = await page.evaluate(() => {
      const row = window.BOARD_DATA.boards.binance.find(item => item.symbol === 'AI');
      const original = { ...row };
      Object.assign(row, { name: 'Gensyn', englishName: 'Gensyn', koreanName: '젠신', circulatingSupply: 1304675313,
        totalSupply: 10000000000, supplyDetail: 'known_gensyn_tokenomics|client_identity' });
      normalizeKnownAssetIdentities();
      normalizeKoreanAssetNames();
      const result = { name: row.name, supply: row.circulatingSupply, total: row.totalSupply,
        rawAlias: normalizedListingSymbols(window.BOARD_DATA.boards.bithumb.find(item => item.symbol === 'AI')),
        wrongInfo: Boolean(window.BOARD_DATA.coinInfo.AI.sources.bithumb) };
      Object.assign(row, original);
      return result;
    });
    assert.equal(identityChecks.name, 'Sleepless AI', 'old browser snapshots cannot rename Sleepless AI to Gensyn');
    assert.equal(identityChecks.supply, null, 'wrong cached Gensyn quantities are discarded, not fabricated');
    assert.equal(identityChecks.total, null);
    assert.deepEqual(identityChecks.rawAlias, ['AIGENSYN'], 'Gensyn does not leak its raw AI ticker into spot/futures lookups');
    assert.equal(identityChecks.wrongInfo, false, 'the AI detail panel never includes Gensyn documentation');
    await page.locator('#searchInput').fill('BTC');
    assert.ok(await page.locator('#tableBody tr').count() > 0);
    assert.equal(await page.locator('#tableBody [data-listing-board="upbit"] time').first().textContent(), '2017-10-24');
    assert.equal(await page.locator('#tableBody [data-listing-board="binance"] time').first().textContent(), '2020-01-02');
    assert.equal(await page.locator('#thListingDate').isVisible(), true);
    assert.equal(await page.locator('#marketListingExchange, #marketExchangeListingSort').count(), 0, 'listing exchange dropdowns are removed on every viewport');
    assert.equal(await page.locator('#marketListingTitle').textContent(), '상장일');
    assert.equal(await page.locator('#tableBody tr').first().locator('td.spot-listing-cell').count(), 1, 'both exchanges share one listing-date cell');
    assert.deepEqual(await page.locator('#tableBody tr').first().locator('.spot-listing-board').allTextContents(), ['업비트', '바이낸스']);
    assert.equal(await page.locator('#thUpbitListingDate, #thBinanceListingDate').count(), 0);
    await page.locator('#tabCoinbase').click();
    await page.locator('#searchInput').fill('BTC');
    assert.equal(await page.locator('#tableBody .spot-listing-cell time').first().textContent(), '2021-01-03');
    await page.locator('#tabBinance').click();
    await page.locator('#searchInput').fill('');
    const listingCalls = calls.length;
    for (const [board, newest, oldest] of [
      ['upbit', ['ETH', 'SOL', 'BTC'], ['BTC', 'SOL', 'ETH']],
      ['binance', ['ETH', 'BTC', 'SOL'], ['SOL', 'BTC', 'ETH']],
    ]) {
      await page.locator('#thCap').click();
      await page.evaluate(() => { state.page = 2; });
      const header = page.locator('#thListingDate');
      const sortButton = page.locator(`#tableBody [data-market-listing-sort="${board}"]`).first();
      await sortButton.click();
      assert.equal(await header.getAttribute('aria-sort'), 'descending');
      assert.equal(await page.evaluate(() => state.page), 1);
      assert.deepEqual(await page.evaluate(() => getRows().slice(0, 3).map(row => row.symbol)), newest);
      assert.equal(await sortButton.getAttribute('aria-pressed'), 'true');
      assert.equal(await sortButton.locator('.spot-listing-arrow').textContent(), '↓');
      await sortButton.press('Enter');
      assert.equal(await header.getAttribute('aria-sort'), 'ascending');
      assert.deepEqual(await page.evaluate(() => getRows().slice(0, 3).map(row => row.symbol)), oldest);
      assert.equal(await page.evaluate(() => getRows().slice(3).every(row => listingDateSortValue(marketListingRow(row, marketListingSortBoard(), buildMarketListingLookup()), marketListingSortBoard()) === null)), true);
      await sortButton.press('Space');
      assert.equal(await header.getAttribute('aria-sort'), 'descending');
      assert.deepEqual(await page.evaluate(() => getRows().slice(0, 3).map(row => row.symbol)), newest);
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.marketListingSort), board);
      assert.equal(await page.locator('#marketListingTitle').textContent(), '상장일', 'the header stays a single plain line while dates sort');
    }
    assert.equal(await page.evaluate(() => marketListingRow({ symbol: 'BTC', englishName: 'Different token', exchange: 'coinbase' }, 'binance', buildMarketListingLookup())), null, 'same ticker is not sufficient to copy a listing date');
    for (const width of [1440, 1280, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      if (width < 820) {
        await page.locator('#tableBody [data-market-listing-sort="upbit"]').first().click();
        assert.equal(await page.locator('#thListingDate').getAttribute('aria-sort'), 'descending');
        await page.locator('#tableBody [data-market-listing-sort="binance"]').first().click();
        await page.locator('#tableBody [data-market-listing-sort="binance"]').first().click();
        assert.deepEqual(await page.evaluate(() => getRows().slice(0, 3).map(row => row.symbol)), ['SOL', 'BTC', 'ETH']);
        assert.ok(await page.evaluate(() => {
          const saved = data.spotListings.upbit['BTC/KRW'];
          try {
            data.spotListings.upbit['BTC/KRW'] = { ...saved, basis: 'symbol_start' };
            render();
            const cell = document.querySelector('#tableBody tr[data-live-product="BTCUSDT"] .spot-listing-cell');
            const row = cell.querySelector('[data-listing-board="upbit"]');
            return cell.scrollWidth <= cell.clientWidth + 1 && row.scrollWidth <= row.clientWidth + 1;
          } finally {
            data.spotListings.upbit['BTC/KRW'] = saved;
            render();
          }
        }), 'long date prefixes still fit the combined mobile cell');
      }
      if (width > 820) assert.ok(await page.evaluate(() => {
        const centers = ['thRating', 'marketListingTitle', 'thFdv'].map(id => {
          const range = document.createRange();
          range.selectNodeContents(document.getElementById(id));
          const box = range.getBoundingClientRect();
          return box.y + box.height / 2;
        });
        return Math.max(...centers) - Math.min(...centers) < 2;
      }), 'listing heading shares its neighboring headings baseline');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (process.env.LISTING_SORT_SCREENSHOT_PREFIX) {
        await page.locator('#tableBody tr').first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${process.env.LISTING_SORT_SCREENSHOT_PREFIX}-market-${width}.png` });
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(calls.length, listingCalls, 'both exchange date sorts use existing local data');
    await page.locator('#thCap').click();
    assert.deepEqual(await page.locator('#marketTable thead th').evaluateAll(headers => headers.map(header =>
      header.id === 'thListingDate' ? header.querySelector('#marketListingTitle').textContent : header.textContent)),
      ['순번', '코인', '심볼', '가격', '시세차이', '시총 ↓', '등급', '상장일', '선물상장', '유통 정보', '시총 출처']);
    assert.equal(await page.locator('#tableBody tr').first().locator('.rating-cell').innerText(), 'A+');
    assert.equal(await page.locator('#tableBody tr').first().locator('.coin-rating').getAttribute('href'),
      'https://www.apywa.io/en/cryptocurrencies/bitcoin');
    assert.match(await page.locator('#tableBody tr').first().locator('.coin-rating').getAttribute('title'), /APYWA.*2026-10-19/);
    assert.equal(await page.evaluate(() => renderCoinRating({})), '<span class="coin-rating grade-n" title="APYWA 평가 없음 또는 자산 일치 미확인">-</span>');
    assert.doesNotMatch(await page.evaluate(() => renderCoinRating({ apywaRating: { grade: 'A+', slug: '"><script>' } })), /<script>|href=/);
    assert.match(await page.evaluate(() => renderCoinRating({ apywaRating: { grade: 'B', slug: 'bitcoin', date: '2026-10-19', stale: true } })), /갱신 지연/);
    assert.match(await page.evaluate(() => renderCoinRating({ apywaRating: { grade: '', scoreOnly: true, score: 95.1, slug: 'bitcoin' } })), /95\.1점/);
    assert.equal(await page.evaluate(() => getRowRatingSortValue({ apywaRating: { scoreOnly: true, score: 95.1, slug: 'bitcoin' } })), 95.1);
    assert.equal(await page.evaluate(() => getRowRatingSortValue({ apywaRating: { scoreOnly: true, score: 101, slug: 'bitcoin' } })), null);
    const gradeOrder = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'D-', 'NR'];
    const ratingApiCalls = calls.length;
    await page.evaluate(grades => {
      window.ratingSortOriginalRows = data.boards.binance;
      const template = data.boards.binance.find(row => row.symbol === 'BTC');
      data.boards.binance = grades.map((grade, index) => ({ ...template,
        symbol: `RATING${index}`, compareSymbol: `RATING${index}`, pair: `RATING${index}/USDT`,
        sortCapUsd: index + 1, apywaRating: { slug: 'bitcoin', grade },
      })).concat([
        { ...template, symbol: 'RATINGTIE', compareSymbol: 'RATINGTIE', pair: 'RATINGTIE/USDT', sortCapUsd: 1000,
          apywaRating: { slug: 'bitcoin', grade: 'A' } },
        { ...template, symbol: 'MISSING', compareSymbol: 'MISSING', pair: 'MISSING/USDT', apywaRating: null },
        { ...template, symbol: 'INVALID', compareSymbol: 'INVALID', pair: 'INVALID/USDT', apywaRating: { slug: 'bitcoin', grade: 'FAKE' } },
      ]);
      state.query = '';
      state.page = 2;
    }, gradeOrder);
    const expectedHigh = ['A+', 'A', 'A', ...gradeOrder.slice(2), '-', '-'];
    const expectedLow = [...gradeOrder.slice(2).reverse(), 'A', 'A', 'A+', '-', '-'];
    await page.locator('#thRating').click();
    assert.deepEqual(await page.locator('#tableBody .rating-cell').allTextContents(), expectedHigh);
    assert.equal(await page.locator('#thRating').innerText(), '등급 ↓');
    assert.equal(await page.locator('#thRating').getAttribute('aria-sort'), 'descending');
    assert.equal(await page.evaluate(() => state.page), 1);
    assert.equal(await page.evaluate(() => getRows()[1].symbol), 'RATINGTIE', 'same grades retain market-cap descending order');
    await page.locator('#thRating').click();
    assert.deepEqual(await page.locator('#tableBody .rating-cell').allTextContents(), expectedLow);
    assert.equal(await page.locator('#thRating').innerText(), '등급 ↑');
    await page.locator('#thRating').focus();
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.locator('#tableBody .rating-cell').allTextContents(), expectedHigh);
    assert.equal(calls.length, ratingApiCalls, 'rating sorting is entirely local');
    await page.evaluate(() => { data.boards.binance = window.ratingSortOriginalRows; delete window.ratingSortOriginalRows; });
    await page.locator('#thCap').click();
    assert.equal(await page.locator('#thCap').innerText(), '시총 ↓');
    assert.equal(await page.locator('#thRating').innerText(), '등급');
    console.log('PASS: every APYWA grade sorts both ways, missing grades stay last, stable cap ties, keyboard control, page reset and no extra requests.');
    const robinhoodCalls = calls.length;
    await page.locator('#tabRobinhood').click();
    assert.equal(await page.locator('#baseBoardSelect').inputValue(), 'robinhood');
    assert.equal(await page.locator('#statRobinhood').innerText(), '61 / 60');
    assert.match(await page.locator('#footerNote').innerText(), /로빈후드.*기준가.*외부 자료/);
    assert.equal(await page.evaluate(() => buildLivePriceTarget()), null, 'Robinhood never borrows another exchange websocket quote');
    await page.locator('#searchInput').fill('BTC');
    assert.match(await page.locator('#tableBody tr').first().locator('.price-main').innerText(), /123/);
    assert.match(await page.locator('#tableBody tr').first().locator('.price-main').getAttribute('title'), /로빈후드 기준가/);
    await page.locator('#searchInput').fill('UNPRICED');
    assert.equal(await page.locator('#tableBody .price-main').innerText(), '미확인');
    await page.locator('#searchInput').fill('');
    await page.locator('#compareBoardSelect').selectOption('binance');
    const common = await page.evaluate(() => getRows().every(row => data.boards.binance.some(other => getComparableSymbol(other) === getComparableSymbol(row))));
    assert.equal(common, true, 'Robinhood comparison uses actual listing intersection');
    await page.locator('#compareBoardSelect').selectOption('');
    assert.equal(await page.evaluate(() => getRows().length), 61);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Robinhood page fits ${width}px`);
      await page.locator('#tabRobinhood').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(process.env.TEMP || root, `blockscope-robinhood-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(calls.length, robinhoodCalls, 'Robinhood switching, filtering and sorting are local');
    const comparisonSlots = ['#compareBoardSelect', '#compareBoardSelect2', '#compareBoardSelect3'];
    const comparisonBoards = ['binance', 'upbit', 'bithumb', 'coinbase', 'robinhood'];
    for (const base of comparisonBoards) {
      await page.locator('#baseBoardSelect').selectOption(base);
      for (const slot of comparisonSlots) {
        for (const target of comparisonBoards.filter(board => board !== base)) {
          for (const otherSlot of comparisonSlots) await page.locator(otherSlot).selectOption('');
          await page.locator(slot).selectOption(target);
          assert.equal(await page.locator(slot).inputValue(), target, `${base} -> ${target} remains selected in ${slot}`);
          const compared = await page.evaluate(({ base, target }) => {
            const targetSymbols = new Set(getBoardRows(target).map(getComparableSymbol));
            return { actual: getRows().map(getComparableSymbol).sort(),
              expected: getBoardRows(base).filter(row => targetSymbols.has(getComparableSymbol(row))).map(getComparableSymbol).sort() };
          }, { base, target });
          assert.deepEqual(compared.actual, compared.expected, `${base} -> ${target} uses a real intersection in ${slot}`);
          assert.ok(compared.actual.includes('BTC'), 'comparison must contain common coins, not pass with an empty list');
        }
      }
    }
    for (const slot of comparisonSlots) await page.locator(slot).selectOption('');
    await page.locator('#baseBoardSelect').selectOption('bithumb');
    await page.locator('#compareBoardSelect').selectOption('coinbase');
    await page.locator('#compareBoardSelect2').selectOption('robinhood');
    await page.locator('#compareBoardSelect3').selectOption('binance');
    assert.equal(await page.locator('#compareBoardSelect2').inputValue(), 'robinhood', 'Robinhood remains selected alongside Coinbase and Binance');
    const multiComparison = await page.evaluate(() => ({
      actual: getRows().map(getComparableSymbol).sort(),
      expected: getBoardRows('bithumb').filter(row => ['coinbase', 'robinhood', 'binance'].every(board =>
        getBoardRows(board).some(other => getComparableSymbol(other) === getComparableSymbol(row)))).map(getComparableSymbol).sort(),
    }));
    assert.deepEqual(multiComparison.actual, multiComparison.expected, 'all three comparison slots participate together');
    for (const slot of comparisonSlots) await page.locator(slot).selectOption('');
    await page.locator('#compareBoardSelect').selectOption('robinhood');
    await page.locator('#compareSwapBtn').click();
    assert.equal(await page.locator('#baseBoardSelect').inputValue(), 'robinhood');
    assert.equal(await page.locator('#compareBoardSelect').inputValue(), 'bithumb');
    await page.locator('#compareSwapBtn').click();
    assert.equal(await page.locator('#baseBoardSelect').inputValue(), 'bithumb');
    assert.equal(await page.locator('#compareBoardSelect').inputValue(), 'robinhood');
    await page.locator('#thRating').click();
    await page.locator('#searchInput').fill('BTC');
    assert.equal(await page.locator('#compareBoardSelect').inputValue(), 'robinhood', 'sorting and searching cannot clear Robinhood');
    await page.locator('#searchInput').fill('');
    for (const slot of comparisonSlots) await page.locator(slot).selectOption('');
    await page.locator('#thCap').click();
    console.log('PASS: all 20 directed exchange pairs in every comparison slot, four-exchange intersections, Robinhood swap, and selection persistence during sort/search.');
    await page.locator('#tabBinance').click();
    console.log('PASS: Robinhood tab, counts, indicative-price provenance, missing-price handling, no wrong websocket, comparisons, local search and desktop/mobile layout.');
    await page.locator('#tabUpbit').click();
    for (const symbol of ['BLAST', 'SOPH']) {
      await page.locator('#searchInput').fill(symbol);
      assert.equal(await page.locator('#tableBody .asset-risk-badge.delisting').count(), 1, `${symbol} termination overrides a cached caution badge`);
      assert.equal(await page.locator('#tableBody .asset-risk-badge.warning').count(), 0);
    }
    const noticeChecks = await page.evaluate(() => {
      const row = window.BOARD_DATA.boards.upbit.find(item => item.symbol === 'BLAST');
      const entry = window.BOARD_DATA.scheduledDelistings.upbit.BLAST;
      const original = { ...entry };
      entry.cancelled = true;
      const cancelled = getAssetRiskFlags(row, 'upbit').some(flag => flag.type === 'delisting');
      delete entry.cancelled;
      entry.expires = '2000-01-01';
      const expired = getAssetRiskFlags(row, 'upbit').some(flag => flag.type === 'delisting');
      Object.assign(entry, original);
      return { cancelled, expired };
    });
    assert.deepEqual(noticeChecks, { cancelled: false, expired: false });
    const noticeDelayVisible = await page.evaluate(() => {
      const original = window.BOARD_DATA.noticeRefresh;
      window.BOARD_DATA.noticeRefresh = { upbit: { error: 'temporary_failure' } };
      renderAutoStatus();
      const visible = document.getElementById('autoUpdateStatus').textContent.includes('공지 확인 지연');
      window.BOARD_DATA.noticeRefresh = original;
      renderAutoStatus();
      return visible;
    });
    assert.equal(noticeDelayVisible, true, 'notice collection errors are visible instead of appearing fully up to date');
    const healthDelayVisible = await page.evaluate(() => {
      const original = window.BOARD_DATA.refreshHealth;
      window.BOARD_DATA.refreshHealth = { state: 'degraded' };
      renderAutoStatus();
      const visible = document.getElementById('autoUpdateStatus').textContent.includes('일부 데이터 갱신 지연')
        && document.getElementById('autoUpdatePill').classList.contains('stale');
      window.BOARD_DATA.refreshHealth = original;
      renderAutoStatus();
      return visible;
    });
    assert.equal(healthDelayVisible, true, 'cached market data never appears fully refreshed during component recovery');
    const historyApiCalls = calls.filter(call => call.startsWith('/api/market-data')).length;
    const historyNow = Math.floor(Date.now() / 1000);
    historyFixture = { generatedAt: historyNow, refreshHealth: { checkedAt: historyNow, state: 'degraded', components: {
        coinbase_futures: { state: 'degraded', lastSuccessAt: historyNow - 1800, needsAttention: false },
      }, events: [
        { at: historyNow, kind: 'recovered', component: 'upbit_notices', durationSeconds: 600 },
        { at: historyNow - 10, kind: 'failure', component: 'coinbase_futures' },
        { at: historyNow - 20, kind: 'fallback', component: 'upbit_notices' },
        { at: historyNow - 30, kind: 'maintenance', component: 'pipeline', commit: 'a'.repeat(40), title: '<img src=x onerror=window.historyXss=1>', detail: '검증된 개발 수정' },
        ...Array.from({ length: 24 }, (_, index) => ({ at: historyNow - 60 - index * 60, kind: 'recovered', component: 'binance' })),
      ] }, comparisonHealth: { checkedAt: historyNow * 1000, counts: { delayed: 1 }, activeAlerts: 1, newAlerts: 1,
        rows: [['upbit', 'BTC', 'delayed', 'coinbase']],
        sourceChecks: { binance_futures: true, coinbase_futures: false, bybit_futures: true, news: true, l1fees: false, l2fees: true, market_snapshot: true, defillama: true, apywa: true },
        events: [{ at: historyNow * 1000, kind: 'attention', newAlerts: 1, counts: { delayed: 1 }, sourceChecks: { l1fees: false } }] } };
    const migrated = await page.evaluate(() => {
      const old = { boards: {}, refreshHealth: { state: 'degraded', events: [{ title: 'old-admin-history' }], components: { old: {} } },
        noticeRefresh: { upbit: { providers: { secret: {} } } } };
      const originalCache = localStorage.getItem(LAST_GOOD_DATA_KEY);
      localStorage.setItem(LAST_GOOD_DATA_KEY, JSON.stringify(old));
      const result = loadLastGoodData();
      const stored = localStorage.getItem(LAST_GOOD_DATA_KEY);
      if (originalCache === null) localStorage.removeItem(LAST_GOOD_DATA_KEY); else localStorage.setItem(LAST_GOOD_DATA_KEY, originalCache);
      return { result, stored };
    });
    assert.equal(migrated.result.refreshHealth.events, undefined);
    assert.doesNotMatch(migrated.stored, /old-admin-history|providers|components/);
    const diagnosticIds = ['autoStrip', 'autoUpdateStatus', 'lastUpdatedStatus', 'fxRateStatus',
      'manualRefreshBtn', 'manualRefreshHint', 'refreshHistoryBtn', 'priceDifferenceFxStatus', 'priceDifferenceHealth', 'footerNote'];
    for (const id of diagnosticIds) {
      assert.equal(await page.locator('#' + id).count(), 1);
      assert.ok(await page.locator('#' + id).evaluate(element => Boolean(element.closest('#adminDataDiagnostics'))));
      assert.equal(await page.locator('#' + id).isVisible(), false, id + ' is absent from the ordinary page');
    }
    assert.equal(await page.locator('.price-difference-tools a, .price-difference-tools [role="status"]').count(), 0);
    assert.ok(await page.evaluate(() => {
      const saved = screenSettings;
      try {
        for (const statusPosition of ['title', 'summary', 'controls', 'hidden']) {
          screenSettings = normalizeScreenSettings({ ...saved, statusPosition,
            visibleStatus: { auto: false, lastUpdated: false, fx: false, manual: false, manualHint: false } });
          applyScreenSettings();
          if (!document.getElementById('adminDataDiagnostics').contains(autoStrip) || autoStrip.hidden) return false;
        }
        return true;
      } finally { screenSettings = saved; applyScreenSettings(); }
    }), 'old server/local preferences cannot restore public diagnostics or hide management controls');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('#adminLaunchBtn').click();
    assert.equal(await page.locator('#autoStrip').isVisible(), false, 'admin password prompt does not reveal diagnostics');
    await page.locator('#adminPasswordInput').fill(historyPasswordForTests);
    await page.locator('#adminForm').evaluate(form => form.requestSubmit());
    await page.waitForSelector('#adminDataDiagnostics', { state: 'visible' });
    assert.match(await page.locator('#autoUpdateStatus').textContent(), /자동 갱신/);
    assert.match(await page.locator('#footerNote').textContent(), /데이터 생성/);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.locator('#adminDataDiagnostics').scrollIntoViewIfNeeded();
      assert.ok(await page.locator('#adminDataDiagnostics').evaluate(element => element.scrollWidth <= element.clientWidth + 1), width + 'px diagnostics fit');
      await page.screenshot({ path: path.join(process.env.TEMP || root, `blockscope-admin-diagnostics-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#refreshHistoryBtn').click();
    assert.ok(await page.locator('#refreshHistoryModal').isVisible());
    assert.ok(await page.locator('#refreshHistoryAuthForm').isVisible());
    assert.equal(await page.locator('.refresh-history-row').count(), 0, 'admin role alone does not load private history');
    assert.equal(historyRequests.length, 0, 'opening the dialog does not request private records');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.locator('#refreshHistoryFooter').isVisible(), false);
      const promptBox = await page.locator('.refresh-history-card').boundingBox();
      assert.ok(promptBox.x >= 0 && promptBox.x + promptBox.width <= width + 1);
      await page.screenshot({ path: path.join(process.env.TEMP || root, `blockscope-refresh-password-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => renderRefreshHistory());
    assert.equal(await page.locator('.refresh-history-row').count(), 0, 'calling the renderer cannot bypass verification');
    await page.locator('#refreshHistoryPassword').fill('wrong');
    await page.locator('#refreshHistorySubmitBtn').click();
    await page.waitForFunction(() => document.querySelector('#refreshHistoryAuthError').textContent.includes('맞지 않습니다'));
    assert.equal(await page.locator('#refreshHistoryPassword').inputValue(), '');
    assert.equal(await page.locator('.refresh-history-row').count(), 0);
    await page.locator('#refreshHistoryPassword').fill(historyPasswordForTests);
    await page.locator('#refreshHistorySubmitBtn').click();
    await page.waitForSelector('.refresh-history-row');
    assert.equal(await page.locator('#refreshHistoryPassword').inputValue(), '');
    assert.match(await page.locator('#refreshHistorySubtitle').textContent(), /한국시간/);
    const snapshotStatus = page.locator('.refresh-history-status').filter({ has: page.getByRole('heading', { name: '조회 시점 상태', exact: true }) });
    assert.match(await snapshotStatus.textContent(), /코인베이스 선물.*자동 재시도 중/);
    const comparisonStatus = page.locator('.refresh-history-status').filter({ hasText: '시세·자료 전체 자동 점검' });
    assert.match(await comparisonStatus.textContent(), /지속 장애 1개.*신규 알림 대상 1개/);
    assert.match(await comparisonStatus.textContent(), /지속 장애 알림 대상 확인/);
    assert.match(await comparisonStatus.textContent(), /바이낸스 선물 실시간 연결.*정상 확인/);
    assert.match(await comparisonStatus.textContent(), /바이비트 선물 실시간 연결.*정상 확인/);
    assert.match(await comparisonStatus.textContent(), /L1 수수료.*자동 재시도 중/);
    assert.match(await comparisonStatus.textContent(), /L1 수수료 지연/);
    assert.equal(await page.locator('.refresh-history-row').count(), 28);
    assert.equal(await page.locator('#refreshHistoryBody img').count(), 0, 'development notes are escaped, not executed');
    assert.equal(await page.evaluate(() => window.historyXss || 0), 0);
    assert.match(await page.locator('[data-history-kind="failure"]').textContent(), /마지막 정상 데이터/);
    assert.doesNotMatch(await page.locator('[data-history-kind="failure"]').textContent(), /복구 완료/);
    await page.locator('#refreshHistoryFilter').selectOption('maintenance');
    assert.equal(await page.locator('.refresh-history-row').count(), 1);
    assert.equal(await page.locator('.refresh-history-detail a').getAttribute('href'), `https://github.com/fnfnfn3232/coin/commit/${'a'.repeat(40)}`);
    await page.locator('#refreshHistoryFilter').selectOption('automatic');
    assert.equal(await page.locator('.refresh-history-row').count(), 27);
    await page.locator('#refreshHistoryFilter').selectOption('all');
    const filteredRequests = historyRequests.length;
    await page.evaluate(() => {
      refreshHistoryData.refreshHealth.events.find(event => event.kind === 'maintenance').title = '갱신 장애 자동 복구와 감시 추가';
      renderRefreshHistory();
    });
    assert.equal(historyRequests.length, filteredRequests, 'filtering never resends the password');
    await page.locator('.refresh-history-footer a').last().focus();
    await page.keyboard.press('Tab');
    assert.ok(await page.locator('#refreshHistoryCloseBtn').evaluate(element => element === document.activeElement));
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const box = await page.locator('.refresh-history-card').boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= 845, `${width}px history modal fits viewport`);
      assert.ok(await page.locator('#refreshHistoryBody').evaluate(element => element.scrollWidth <= element.clientWidth + 1), `${width}px history text does not overflow`);
      const close = await page.locator('#refreshHistoryCloseBtn').boundingBox();
      await page.locator('#refreshHistoryBody').evaluate(element => element.scrollTop = element.scrollHeight);
      assert.equal((await page.locator('#refreshHistoryCloseBtn').boundingBox()).y, close.y, 'close control stays visible while scrolling');
      await page.locator('#refreshHistoryBody').evaluate(element => element.scrollTop = 0);
      await page.screenshot({ path: path.join(process.env.TEMP || root, `blockscope-refresh-history-${width}.png`) });
    }
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#refreshHistoryModal').evaluate(element => element.classList.contains('hidden')));
    assert.ok(await page.locator('#refreshHistoryBtn').evaluate(element => element === document.activeElement));
    await page.locator('#refreshHistoryBtn').click();
    assert.ok(await page.locator('#refreshHistoryAuthForm').isVisible(), 'each reopening requires a fresh password');
    assert.equal(await page.locator('.refresh-history-row').count(), 0);
    let releaseHistory;
    historyGate = new Promise(resolve => releaseHistory = resolve);
    const delayedResponse = page.waitForResponse(response => response.url().includes('/api/admin/refresh-history'));
    await page.locator('#refreshHistoryPassword').fill(historyPasswordForTests);
    await page.locator('#refreshHistorySubmitBtn').click();
    await page.locator('#refreshHistoryCloseBtn').click();
    releaseHistory();
    await delayedResponse;
    historyGate = null;
    await page.waitForTimeout(50);
    assert.ok(await page.locator('#refreshHistoryModal').evaluate(element => element.classList.contains('hidden')));
    assert.equal(await page.locator('#refreshHistoryBody').textContent(), '', 'late successful verification cannot restore closed records');
    assert.ok(await page.evaluate(() => refreshHistoryData === null));
    await page.locator('#refreshHistoryBtn').click();
    await page.locator('#refreshHistoryPassword').fill(historyPasswordForTests);
    await page.locator('#refreshHistorySubmitBtn').click();
    await page.waitForSelector('.refresh-history-row');
    const storedHistoryData = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, market: window.BOARD_DATA }));
    assert.doesNotMatch(storedHistoryData, /AdminHistoryPasswordForTests1|검증된 개발 수정/);
    await page.evaluate(() => showSiteLock());
    assert.ok(await page.locator('#refreshHistoryModal').evaluate(element => element.classList.contains('hidden')));
    assert.equal(await page.locator('#refreshHistoryBody').textContent(), '');
    await page.evaluate(() => openRefreshHistory());
    assert.ok(await page.locator('#refreshHistoryModal').evaluate(element => element.classList.contains('hidden')), 'locked sessions cannot reopen protected history');
    await page.evaluate(() => {
      hideSiteLock();
      renderAutoStatus();
    });
    await page.locator('#adminCloseBtn').click();
    assert.equal(await page.locator('#adminDataDiagnostics').isVisible(), false);
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(calls.filter(call => call.startsWith('/api/market-data')).length, historyApiCalls, 'history viewing and filtering need no extra data requests');
    console.log('PASS: fresh admin password per history opening, failed verification, private-data redaction, cache migration, no credential storage, late-response cleanup, history filtering and mobile layout.');
    await page.locator('#searchInput').fill('');
    await page.evaluate(() => {
      const row = document.querySelector('#tableBody tr');
      row.querySelector('.price-main').textContent = '112,669,000원';
      row.querySelector('.cap-main').textContent = '2267조 312억원';
      row.querySelector('.supply-main').textContent = '유통량 1,863억 3,541만개 · 총발행량 1,895억 5,524만개 · 유통비율 98.3%';
    });
    for (const width of [1920, 1440, 1280, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const layout = await page.evaluate(() => {
        const nodes = [...document.querySelectorAll('#tableBody .price-main, #tableBody .cap-main, #tableBody .supply-main')];
        return {
          pageFits: document.documentElement.scrollWidth <= innerWidth + 1,
          coinWidth: document.querySelector('#tableBody tr td:nth-child(2)').getBoundingClientRect().width,
          panelWidth: document.querySelector('.table-wrap').getBoundingClientRect().width,
          tableWidth: document.querySelector('#marketTable').getBoundingClientRect().width,
          tableFits: document.querySelector('#marketTable').getBoundingClientRect().width <= document.querySelector('.table-wrap').clientWidth + 1,
          cells: nodes.map(node => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const lines = [...new Set([...range.getClientRects()].map(rect => Math.round(rect.top)))];
            const box = node.getBoundingClientRect();
            const cell = node.closest('td').getBoundingClientRect();
            return { lines: lines.length, wraps: node.classList.contains('supply-main'),
              fits: box.right <= cell.right + 1 && box.left >= cell.left - 1,
              accessible: node.scrollWidth <= node.clientWidth + 1 || getComputedStyle(node).overflowX === 'auto' };
          }),
        };
      });
      assert.ok(layout.pageFits, `spot table stays within the page at ${width}px`);
      if (width > 820) {
        assert.ok(layout.tableFits, `compact spot table shows every column without scrolling at ${width}px: ${layout.tableWidth} / ${layout.panelWidth}`);
        assert.ok(layout.panelWidth <= 1240, `spot table retains the original panel width at ${width}px`);
        assert.ok(layout.coinWidth >= 170, `spot coin names retain readable space at ${width}px`);
      }
      assert.ok(layout.cells.every(cell => cell.lines === 1 || cell.wraps), `spot prices and caps stay on one line; supply wraps within its column at ${width}px`);
      assert.ok(layout.cells.every(cell => cell.fits && cell.accessible), `spot values never overlap or hide text at ${width}px`);
      if (width === 1920 || width === 390) {
        await page.locator('#tableBody tr').first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(process.env.TEMP || root, `blockscope-spot-layout-${width}.png`) });
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#tabBinance').click();
    assert.ok(await page.locator('#tableBody tr').count() > 1);
    await page.locator('#resourcesMenuBtn').click();
    assert.equal(calls.filter(call => /^\/api\/l[12]-fees$/.test(call)).length, 2, 'both fee layers are prefetched once before visiting their tabs');

    async function openResource(mode) {
      if (mode === 'l1fees' || mode === 'l2fees') {
        if (!await page.locator('[data-defi-view]').count()) {
          await page.locator('[data-resource-view="ranking"]').click();
        }
        await page.locator(`[data-defi-view="${mode}"]`).click();
      } else {
        await page.locator(`[data-resource-view="${mode}"]`).click();
      }
    }
    assert.equal(await page.locator('.resource-tab').count(), 4);
    assert.deepEqual(await page.locator('.resource-tab').evaluateAll(tabs => tabs.map(tab => tab.dataset.resourceView)), ['futures', 'audit', 'ranking', 'chainmonitor']);
    assert.equal(await page.locator('[data-resource-view="ranking"]').textContent(), '디파이');
    assert.equal(await page.locator('[data-resource-view="l1fees"], [data-resource-view="l2fees"]').count(), 0);
    await openResource('ranking');
    assert.equal(await page.locator('.defi-tabs button').count(), 7);
    assert.equal(await page.locator('.defi-tabs .active').getAttribute('data-ranking-category'), 'tvl');
    await openResource('l2fees');
    await page.waitForSelector('.l2-fees-table');
    assert.equal(await page.locator('.resource-tab.active').getAttribute('data-resource-view'), 'ranking');
    assert.equal(await page.locator('.defi-tabs .active').getAttribute('data-defi-view'), 'l2fees');
    assert.equal(await page.locator('.l2-fees-table tbody tr').count(), fees.l2fees.rows.length);
    await openResource('l1fees');
    await page.waitForSelector('.l2-fees-table');
    assert.equal(await page.locator('.l2-fees-table tbody tr').count(), fees.l1fees.rows.length);
    assert.equal(calls.filter(call => /^\/api\/l[12]-fees$/.test(call)).length, 2, 'tab changes reuse prefetched fees without extra requests');
    await page.locator('[data-l2-sort="total24h"]').click();
    assert.match(await page.locator('.l2-fees-table tbody tr').first().textContent(), /Near/);
    await page.locator('[data-ranking-category="fees"]').click();
    assert.equal(await page.locator('.defi-tabs .active').getAttribute('data-ranking-category'), 'fees');
    assert.ok(await page.locator('#rankingSearchForm').count());
    await page.goBack();
    await page.waitForSelector('.l2-fees-table');
    assert.equal(await page.locator('.defi-tabs .active').getAttribute('data-defi-view'), 'l1fees');
    const feeCallsBeforeReload = calls.filter(call => /^\/api\/l[12]-fees$/.test(call)).length;
    await page.reload();
    await page.waitForSelector('.l2-fees-table');
    assert.equal(calls.filter(call => /^\/api\/l[12]-fees$/.test(call)).length, feeCallsBeforeReload, 'reload renders fresh session cache without waiting for fee API responses');
    assert.equal(await page.locator('.defi-tabs .active').getAttribute('data-defi-view'), 'l1fees');
    assert.equal(await page.locator('.resource-tab.active').textContent(), '디파이');
    await page.screenshot({ path: path.join(process.env.TEMP || root, 'blockscope-defi-desktop.png') });
    console.log('PASS: legacy settings migrate to three parent tabs; all seven DeFi tabs, fee sorting, cross-view navigation, back, and reload.');

    await openResource('l1fees');
    await page.waitForSelector('.l2-fees-table');
    const videoCdp = await page.context().newCDPSession(page);
    const videoInput = page.locator('#l2FeesSearchForm input');
    const videoRows = page.locator('.l2-fees-table tbody tr');
    const videoInputHandle = await videoInput.elementHandle();
    async function composeSyllables(groups) {
      await videoInput.focus();
      for (const group of groups) {
        for (const text of group) {
          await videoCdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
        }
        await videoCdp.send('Input.insertText', { text: group.at(-1) });
        assert.ok(await videoInputHandle.evaluate(input => input.isConnected), 'video regression: the IME input must stay attached after each syllable');
      }
    }
    await composeSyllables([['ㅅ', '소', '솔'], ['ㄹ', '라']]);
    assert.equal(await videoInput.inputValue(), '솔라', 'video regression: Solana text never splits into standalone jamo');
    assert.equal(await videoRows.count(), 1);
    assert.match(await videoRows.textContent(), /Solana/);
    await composeSyllables([['ㄴ', '나']]);
    assert.equal(await videoInput.inputValue(), '솔라나');
    for (let index = 0; index < 3; index++) await videoInput.press('Backspace');
    assert.equal(await videoInput.inputValue(), '');
    assert.equal(await videoRows.count(), fees.l1fees.rows.length);
    await composeSyllables([['ㅂ', '비'], ['ㅌ', '트']]);
    assert.equal(await videoInput.inputValue(), '비트');
    assert.equal(await videoRows.count(), 1, 'video regression: the final syllable is applied, not only the first syllable');
    assert.match(await videoRows.textContent(), /Bitcoin/);
    await videoInput.press('Backspace');
    await videoInput.press('Backspace');
    assert.equal(await videoInput.inputValue(), '');
    assert.equal(await videoRows.count(), fees.l1fees.rows.length, 'video regression: deleting Bitcoin restores every chain');
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await videoInput.focus();
      await videoCdp.send('Input.imeSetComposition', { text: '솔라', selectionStart: 2, selectionEnd: 2 });
      const bounds = await videoInput.boundingBox();
      await page.mouse.click(bounds.x + bounds.width - 24, bounds.y + bounds.height / 2);
      assert.equal(await videoInput.inputValue(), '', `video regression: ${width}px native clear during composition`);
      assert.equal(await videoRows.count(), fees.l1fees.rows.length);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    console.log('PASS: video sequence Solana -> clear -> Bitcoin -> clear, syllable composition, and native clear during composition.');
    if (process.env.SEARCH_VIDEO_ONLY) {
      assert.deepEqual(errors, []);
      return;
    }

    await openResource('futures');
    assert.equal(await page.locator('.futures-tab').count(), 3);
    const btcFutureDate = page.locator('tr[data-live-product="BTCUSDT"] [data-futures-listing-date]');
    assert.equal(await btcFutureDate.locator('time').textContent(), '2022-01-02', 'the futures contract date is not its spot date');
    assert.match(await btcFutureDate.locator('a').getAttribute('title'), /onboardDate/);
    const futureDateHeader = page.locator('[data-futures-sort="listingDate"]');
    const futureContracts = () => page.locator('.futures-table tbody tr').evaluateAll(rows => rows.slice(0, 3).map(row => row.dataset.liveProduct));
    const futuresCalls = calls.length;
    await page.evaluate(() => { futuresPage = 2; });
    await futureDateHeader.click();
    assert.deepEqual(await futureContracts(), ['BTCUSDT', 'SOLUSDT', 'ETHUSDT']);
    assert.equal(await futureDateHeader.locator('..').getAttribute('aria-sort'), 'descending');
    assert.equal(await page.evaluate(() => futuresPage), 1);
    await futureDateHeader.press('Enter');
    assert.deepEqual(await futureContracts(), ['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
    assert.equal(await futureDateHeader.locator('..').getAttribute('aria-sort'), 'ascending');
    assert.equal(await page.evaluate(() => getCurrentAppHistoryState().futuresSortKey), 'listingDate');
    assert.equal(await page.evaluate(() => Array.from(document.querySelectorAll('.futures-table tbody tr')).slice(3).every(row => !row.querySelector('[data-futures-listing-date] time'))), true);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      if (width < 820) {
        await page.locator('[data-futures-sort-select]').selectOption('listingDate-desc');
        assert.deepEqual(await futureContracts(), ['BTCUSDT', 'SOLUSDT', 'ETHUSDT']);
        await page.locator('[data-futures-sort-select]').selectOption('listingDate-asc');
        assert.deepEqual(await futureContracts(), ['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
      }
      assert.equal(await btcFutureDate.locator('time').isVisible(), true);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (width < 820) {
        const label = await btcFutureDate.locator('.futures-date-label').boundingBox();
        const value = await btcFutureDate.locator('time').boundingBox();
        assert.ok(label.x < value.x && Math.abs(label.y - value.y) < 4, 'mobile listing label and date share a row');
      }
      if (process.env.LISTING_SCREENSHOT_PREFIX) await page.screenshot({ path: `${process.env.LISTING_SCREENSHOT_PREFIX}-binance-futures-${width}.png` });
      if (process.env.LISTING_SORT_SCREENSHOT_PREFIX) await page.screenshot({ path: `${process.env.LISTING_SORT_SCREENSHOT_PREFIX}-futures-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(calls.length, futuresCalls, 'futures date sorting makes no extra API requests');
    await page.locator('[data-futures-sort="cap"]').click();
    await page.locator('#futuresSearchForm input').fill('CTUSDT');
    const legacyCt = page.locator('tr[data-live-product="CTUSDT"] .futures-cap').last();
    assert.doesNotMatch(await legacyCt.textContent(), /138\.23|33,656|\$0/, 'legacy poisoned CT cap is not rendered or treated as zero');
    await page.locator('#futuresSearchForm input').fill('');
    await page.locator('[data-futures-exchange="bybit"]').click();
    const bybitRows = page.locator('.futures-table tbody tr');
    await page.waitForFunction(() => document.querySelectorAll('.futures-table tbody tr').length === 50);
    assert.equal(await bybitRows.count(), 50);
    if (process.env.BYBIT_LIVE_TEST) {
      const meta = await page.locator('.futures-meta').textContent();
      assert.ok(Number(meta.match(/총 ([\d,]+)개/)[1].replaceAll(',', '')) > 100);
      await page.locator('#futuresSearchForm input').fill('BTCUSDT');
      const btcRow = page.locator('tr[data-live-product="BTCUSDT"]');
      assert.equal(await btcRow.count(), 1);
      assert.match(await btcRow.textContent(), /비트코인/);
      assert.ok(!/\$0(?:\s|원)/.test(await btcRow.locator('[data-live-price-main]').textContent()));
      assert.equal(await page.locator('.futures-note[role="status"]').count(), 0);
      await page.locator('#futuresSearchForm input').fill('');
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: path.join(process.env.TEMP || root, `blockscope-bybit-live-${width}.png`) });
      }
      assert.deepEqual(errors, []);
      console.log(`PASS: real Bybit public REST, production browser origin/CORS, live contract prices, spot cap linkage and desktop/mobile layout: ${meta}`);
      return;
    }
    assert.equal(bybitCalls.length, 3, 'all instrument pages and one bulk ticker request, even with an empty server snapshot');
    assert.equal(await page.locator('.futures-note[role="status"]').count(), 0, 'server-region 403 does not override successful public quotes');
    assert.ok(!(await bybitRows.allTextContents()).some(text => text.includes('INVALID')));
    const topics = await page.evaluate(() => bybitSockets.at(-1).sent.find(message => message.op === 'subscribe').args);
    assert.equal(topics.length, 50);
    assert.ok(topics.every(topic => topic.startsWith('tickers.') && topic.endsWith('USDT')));
    await page.locator('#futuresSearchForm input').fill('비트코인');
    assert.equal(await bybitRows.count(), 1);
    await page.evaluate(() => {
      const socket = bybitSockets.at(-1);
      socket.onmessage({ data: JSON.stringify({ topic: 'tickers.BTCUSDT', type: 'snapshot', ts: Date.now(), data: { symbol: 'BTCUSDT', lastPrice: '432.1' } }) });
    });
    await page.waitForFunction(() => document.querySelector('[data-live-price-main]')?.textContent.includes('432.1'));
    const price = await bybitRows.locator('[data-live-price-main]').textContent();
    await page.evaluate(() => {
      bybitSockets.at(-1).onmessage({ data: JSON.stringify({ topic: 'tickers.BTCUSDT', type: 'delta', ts: Date.now(), data: { fundingRate: '0.001' } }) });
    });
    assert.equal(await bybitRows.locator('[data-live-price-main]').textContent(), price, 'deltas without lastPrice never erase the price');
    await page.evaluate(() => {
      for (const callback of bybitIntervals.values()) callback();
      bybitSockets.at(-1).onmessage({ data: JSON.stringify({ topic: 'tickers.BTCUSDT', type: 'delta', ts: Date.now(), data: { lastPrice: '500' } }) });
    });
    await page.waitForFunction(() => document.querySelector('[data-live-price-main]')?.textContent.includes('500'));
    assert.ok(await page.evaluate(() => bybitSockets.at(-1).sent.some(message => message.op === 'ping')));
    await page.locator('#futuresSearchForm input').fill('');
    assert.equal(await bybitRows.count(), 50);
    await page.locator('[data-futures-page="2"]').click();
    assert.equal(await bybitRows.count(), 10);
    await page.locator('[data-futures-sort]').click();
    assert.equal(await bybitRows.count(), 50);
    assert.match(await bybitRows.first().textContent(), /TEST58USDT/);
    assert.equal(await bybitRows.first().locator('.futures-underlying > span').textContent(), 'TEST58', 'bundled contracts link to the underlying coin, not a multiplied token supply');
    await page.locator('[data-futures-sort]').click();
    assert.match(await bybitRows.first().textContent(), /BTCUSDT/);
    await page.locator('#futuresSearchForm input').fill('TEST59');
    assert.equal(await bybitRows.count(), 1);
    assert.doesNotMatch(await bybitRows.locator('.futures-cap').textContent(), /\$0|0원/, 'unknown market caps are never displayed as a zero value');
    await page.locator('#futuresSearchForm input').fill('');
    assert.equal(bybitCalls.length, 3, 'search, pagination and sorting use memory, not additional API requests');
    await page.reload();
    await page.waitForSelector('.futures-table');
    assert.equal(await page.locator('.futures-tab.active').getAttribute('data-futures-exchange'), 'bybit');
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.locator('[data-futures-exchange="binance"]').click();
      await page.locator('[data-futures-exchange="bybit"]').click();
      const tab = await page.locator('.futures-tab.active').boundingBox();
      const nav = await page.locator('.futures-tabs').boundingBox();
      assert.ok(tab.x >= nav.x - 1 && tab.x + tab.width <= nav.x + nav.width + 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: path.join(process.env.TEMP || root, `blockscope-bybit-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    failBybitPage = true;
    await page.evaluate(() => { window.testTimeOffset = 600001; });
    await page.locator('[data-futures-exchange="binance"]').click();
    await page.locator('[data-futures-exchange="bybit"]').click();
    await page.waitForSelector('.futures-note[role="status"]');
    assert.equal(await bybitRows.count(), 50, 'partial API refresh cannot erase the last complete list');
    assert.match(await page.locator('.futures-meta').textContent(), /총 60개/);
    const failedCalls = bybitCalls.length;
    await page.locator('#futuresSearchForm input').fill('비트코인');
    await page.locator('#futuresSearchForm input').fill('');
    assert.equal(bybitCalls.length, failedCalls, 'failed requests have a cooldown, including search rerenders');
    failBybitPage = false;
    await page.evaluate(() => { window.testTimeOffset += 60001; });
    await page.locator('[data-futures-exchange="binance"]').click();
    await page.locator('[data-futures-exchange="bybit"]').click();
    await page.waitForFunction(() => !document.querySelector('.futures-note[role="status"]'));
    assert.equal(await bybitRows.count(), 50, 'successful retry restores the complete list and clears the warning');
    await page.evaluate(() => { window.testTimeOffset = 0; });
    await page.locator('[data-futures-exchange="coinbase"]').click();
    assert.equal(await page.evaluate(() => bybitIntervals.size), 0, 'leaving Bybit stops its heartbeat');
    assert.ok(await page.evaluate(() => bybitSockets.every(socket => socket.readyState === 3)), 'leaving Bybit closes every Bybit socket');
    await page.locator('[data-futures-exchange="binance"]').click();
    console.log('PASS: Bybit browser-direct bulk API, all instrument pages, empty server snapshot, spot cap linkage, filters, cached search, pagination, sorting, history/reload, realtime snapshot/delta, heartbeat cleanup, and desktop/mobile layout.');

    const cases = [
      ['futures', '#futuresSearchForm input', '.futures-table tbody tr', 'BTC'],
      ['ranking', '#rankingSearchForm input', '.ranking-table tbody tr', 'zz-no-protocol'],
      ['audit', '#auditSearchForm input', '.audit-table tbody tr', '비트코인'],
      ['l1fees', '#l2FeesSearchForm input', '.l2-fees-table tbody tr', '니어'],
      ['l2fees', '#l2FeesSearchForm input', '.l2-fees-table tbody tr', '베이스'],
    ];
    for (const [mode, selector, rows, query] of cases) {
      await openResource(mode);
      await page.waitForSelector(rows);
      const originalCount = await page.locator(rows).count();
      const historyLength = await page.evaluate(() => history.length);
      const apiCalls = calls.filter(call => /\/api\/(?:l[12]-fees|market-data)/.test(call)).length;
      const originalInput = await page.locator(selector).elementHandle();
      await page.locator(selector).fill(query);
      assert.equal(await page.locator(selector).inputValue(), query);
      assert.ok(await page.locator(selector).evaluate(input => document.activeElement === input));
      assert.ok(await originalInput.evaluate(input => input.isConnected), `${mode} never replaces the live search input`);
      assert.ok(await page.locator(rows).count() < originalCount, `${mode} filters without submit`);
      if (mode === 'l1fees') assert.match(await page.locator(rows).textContent(), /Near/);
      const searchBounds = await page.locator(selector).boundingBox();
      await page.mouse.click(searchBounds.x + searchBounds.width - 24, searchBounds.y + searchBounds.height / 2);
      assert.equal(await page.locator(selector).inputValue(), '', `${mode} native clear button clears the field`);
      assert.equal(await page.locator(rows).count(), originalCount, `${mode} native clear button restores all rows`);
      await page.locator(selector).fill(query);
      await page.locator(selector).press('ControlOrMeta+A');
      await page.locator(selector).press('Backspace');
      assert.equal(await page.locator(rows).count(), originalCount, `${mode} restores all rows when cleared`);
      await page.locator(selector).pressSequentially('zz-no-match', { delay: 10 });
      assert.equal(await page.locator(selector).inputValue(), 'zz-no-match', `${mode} keeps typing focus`);
      assert.equal(await page.locator(rows).count(), 0);
      await page.locator(selector).evaluate(input => {
        input.value = '';
        input.dispatchEvent(new Event('search', { bubbles: false }));
      });
      assert.equal(await page.locator(rows).count(), originalCount, `${mode} supports the native search clear event`);
      assert.equal(await page.evaluate(() => history.length), historyLength, `${mode} does not add history per keystroke`);
      assert.equal(calls.filter(call => /\/api\/(?:l[12]-fees|market-data)/.test(call)).length, apiCalls, `${mode} filters locally`);
      if (mode === 'futures' || mode === 'audit') {
        await page.locator(`[data-${mode}-page="2"]`).click();
        await page.locator(selector).fill(query);
        assert.equal(await page.evaluate(key => history.state[key], mode === 'futures' ? 'futuresPage' : 'upbitAuditPage'), 1);
        await page.locator(selector).fill('');
      }
      if (mode !== 'l1fees' && mode !== 'l2fees') {
        await page.locator(selector).fill(query);
        await page.locator(`[data-${mode}-clear]`).evaluate(button => button.click());
        assert.equal(await page.locator(selector).inputValue(), '', `${mode} reset clears even when focus stays in the input`);
        assert.equal(await page.locator(rows).count(), originalCount);
      }
      console.log(`PASS: ${mode} live search and clear`);
    }

    await openResource('l1fees');
    await page.waitForSelector('.l2-fees-table');
    await page.locator('#l2FeesSearchForm input').focus();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: '니어', selectionStart: 2, selectionEnd: 2 });
    await cdp.send('Input.insertText', { text: '니어' });
    assert.equal(await page.locator('.l2-fees-table tbody tr').count(), 1);
    await cdp.send('Input.imeSetComposition', { text: '니어', selectionStart: 2, selectionEnd: 2, replacementStart: 0, replacementEnd: 2 });
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    assert.equal(await page.locator('#l2FeesSearchForm input').inputValue(), '');
    assert.equal(await page.locator('.l2-fees-table tbody tr').count(), fees.l1fees.rows.length, 'clearing Korean composition restores the full list');
    await page.locator('#l2FeesSearchForm input').evaluate(input => {
      window.composingInput = input;
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      input.value = '니';
      input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    assert.ok(await page.evaluate(() => composingInput.isConnected && document.activeElement === composingInput));
    assert.equal(await page.locator('.l2-fees-table tbody tr').count(), 1);
    await page.locator('[data-l2-refresh]').evaluate(button => button.click());
    await page.waitForFunction(() => !document.querySelector('[data-l2-refresh]').disabled);
    assert.ok(await page.evaluate(() => composingInput.isConnected));
    await page.locator('#l2FeesSearchForm input').evaluate(input => {
      input.value = '니어';
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '어' }));
    });
    assert.equal(await page.locator('.l2-fees-table tbody tr').count(), 1);
    assert.equal(await page.locator('#l2FeesSearchForm input').inputValue(), '니어');
    await page.locator('#l2FeesSearchForm input').evaluate(input => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      input.value = '';
      input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, inputType: 'deleteContentBackward' }));
    });
    assert.equal(await page.locator('.l2-fees-table tbody tr').count(), fees.l1fees.rows.length, 'empty input restores all rows even before compositionend');
    await page.locator('#l2FeesSearchForm input').dispatchEvent('compositionend');
    await page.locator('#l2FeesSearchForm input').fill('니어');
    await page.locator('#l2FeesSearchForm input').evaluate(input => input.setSelectionRange(1, 1));
    await page.locator('#l2FeesSearchForm input').press('Backspace');
    assert.equal(await page.locator('#l2FeesSearchForm input').evaluate(input => input.selectionStart), 0);
    await page.locator('#l2FeesSearchForm input').fill('');
    await page.locator('#l2FeesSearchForm input').press('Enter');
    assert.equal(await page.locator('.l2-fees-table tbody tr').count(), fees.l1fees.rows.length);

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await openResource('l2fees');
      await openResource('l1fees');
      const tabBounds = await page.locator('.defi-tabs .active').boundingBox();
      const navBounds = await page.locator('.defi-tabs').boundingBox();
      assert.ok(tabBounds.x >= navBounds.x - 1 && tabBounds.x + tabBounds.width <= navBounds.x + navBounds.width + 1, `${width}px active DeFi tab scrolls into view`);
      await page.locator('#l2FeesSearchForm input').fill('니어');
      assert.equal(await page.locator('.l2-fees-table tbody tr').count(), 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: path.join(process.env.TEMP || root, `blockscope-live-search-${width}.png`) });
      const bounds = await page.locator('#l2FeesSearchForm input').boundingBox();
      await page.mouse.click(bounds.x + bounds.width - 24, bounds.y + bounds.height / 2);
      assert.equal(await page.locator('#l2FeesSearchForm input').inputValue(), '');
      assert.equal(await page.locator('.l2-fees-table tbody tr').count(), fees.l1fees.rows.length);
    }

    await page.locator('#newsToggleBtn').click();
    await page.waitForSelector('.news-item');
    const newsHtml = await page.locator('.news-text-box').innerHTML();
    const newsCalls = calls.filter(call => call.startsWith('/api/news')).length;
    await page.locator('#newsSearchForm input').fill('should-not-search');
    assert.equal(await page.locator('.news-text-box').innerHTML(), newsHtml);
    assert.equal(calls.filter(call => call.startsWith('/api/news')).length, newsCalls);
    await page.locator('#newsSearchForm').evaluate(form => form.requestSubmit());
    await page.waitForFunction(() => document.querySelector('.news-refresh-status')?.textContent.includes('완료'));
    assert.ok(calls.some(call => call.includes('q=should-not-search')));

    await page.locator('#boardToggleBtn').click();
    await page.waitForSelector('#freeBoardSearchInput');
    await page.locator('#freeBoardSearchInput').fill('not-applied-yet');
    assert.equal(await page.evaluate(() => history.state.freeBoardQuery), '');
    await page.locator('[data-free-board-search]').click();
    assert.equal(await page.evaluate(() => history.state.freeBoardQuery), 'not-applied-yet');
    assert.deepEqual(errors, []);
    console.log('PASS: instant resource filtering, clear/reset, focus/cursor, Korean IME, pagination, local-only queries, mobile, and unchanged news/board search.');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
