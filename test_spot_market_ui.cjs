const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const origin = 'https://fnfnfn3232.github.io';
  const site = origin + '/coin/';
  const data = require('./test_market_fixture.cjs')();
  const now = Date.now();
  const futuresExchanges = ['binance', 'bybit', 'okx', 'coinbase', 'bitget', 'gateio'];
  const futuresLinks = { binance: 'https://www.binance.com/en/futures/BTCUSDT', bybit: 'https://www.bybit.com/trade/usdt/BTCUSDT',
    okx: 'https://www.okx.com/trade-swap/btc-usdt-swap', coinbase: 'https://www.deribit.com/main#/futures?tab=BTC_USDC-PERPETUAL',
    bitget: 'https://www.bitget.com/futures/usdt/BTCUSDT', gateio: 'https://www.gate.com/futures/USDT/BTC_USDT' };
  data.futuresListings = Object.fromEntries(futuresExchanges.map(exchange => [exchange,
    { version: 2, quoteAsset: exchange === 'coinbase' ? 'USDC' : 'USDT', observedAt: now / 1000,
      links: { BTC: futuresLinks[exchange], PEPE: exchange === 'binance' ? 'https://www.binance.com/en/futures/1000PEPEUSDT' : undefined },
      assets: { BTC: ['Bitcoin'], AI: ['Sleepless AI'], PEPE: ['Pepe'] } }]));
  const expiresAt = now + 3600000;
  const token = `v3.${Math.floor(expiresAt / 1000)}.spot-test.admin.owner.0.test-signature`;
  const base = { pair: 'BTC/USDT', nativeCurrency: 'USDT', priceUpdatedAt: Math.floor(now / 1000) };
  data.boards.bybit = [];
  data.boards.gateio = [];
  data.boards.kucoin = [];
  data.boards.bitget = [{ ...data.boards.binance[0], ...base, exchange: 'bitget', spotListingDate: '2018-07-24' }];
  data.spotListings = { bybit: { 'BTC/USDT': { date: '2021-07-15' }, 'KOR/USDT': { date: '2026-11-04' } },
    upbit: { 'BTC/KRW': { date: '2017-10-24', url: 'https://www.upbit.com/service_center/notice?id=123' } },
    bithumb: { 'BTC/KRW': { date: '2020-01-02', at: 1577890800, source: 'bithumb_market_open', coinType: 'C0101',
      englishName: 'Bitcoin', url: 'https://gw.bithumb.com/exchange/v1/comn/intro' },
      'ETH/KRW': { date: '2021-03-04', url: 'https://feed.bithumb.com/notice/123' } } };
  data.boards.bithumb.find(row => row.symbol === 'BTC').coinType = 'C0101';
  data.spotTradingEnds = { bybit: { 'KOR/USDT': { at: Math.floor(now / 1000) + 86400, url: 'https://announcements.bybit.com/' },
    'BTC/USDC': { at: Math.floor(now / 1000) + 86400 }, 'REUSED/USDT': { at: Math.floor(now / 1000) - 1 } } };
  data.spotSpecialTreatment = { bitget: { pairs: ['BTC/USDT'], observedAt: Math.floor(now / 1000) } };
  data.spotMarketStatus = { bybit: { usePublicFeed: true }, bitget: { usePublicFeed: false }, gateio: { usePublicFeed: true }, kucoin: { usePublicFeed: true } };
  data.spotMarketReferences = { bybit: {
    BTC: { englishName: 'Bitcoin', koreanName: '비트코인', referencePriceUsd: 100, marketCapUsd: 1e12,
      circulatingSupply: 19000000, totalSupply: 21000000,
      capSource: 'spot_coinpaprika_asset', capSourceDetail: 'coinpaprika:btc-bitcoin', capUpdatedAt: Math.floor(now / 1000) },
    AI: { englishName: 'Sleepless AI', referencePriceUsd: 0.02, marketCapUsd: 1e7 },
    KOR: { englishName: 'Kor Protocol', circulatingSupply: 2286666667, totalSupply: 10000000000,
      capSource: 'spot_launch_supply_estimate', verifiedListingKey: '1331',
      launchSupplyAt: Math.floor(now / 1000) - 86400, launchSupplyUntil: Math.floor(now / 1000) + 86400 },
    REUSED: { englishName: 'Previous project', referencePriceUsd: 100, marketCapUsd: 1e7, verifiedListingKey: '42' },
  } };
  data.spotMarketReferences.gateio = { BTC: data.spotMarketReferences.bybit.BTC,
    ETH: { englishName: 'Ethereum', referencePriceUsd: 50, marketCapUsd: 600000000, circulatingSupply: 12000000, totalSupply: 12000000 } };
  data.spotMarketReferences.kucoin = { ...data.spotMarketReferences.gateio, REUSED: data.spotMarketReferences.bybit.REUSED };
  data.coinInfo.AI = { englishName: 'Gensyn', koreanName: '젠신', sources: {}, listings: {} };
  const walletNames = { upbit: ['Bitcoin'], bithumb: ['Bitcoin', 'Ethereum'],
    binance: ['BNB Smart Chain', 'Bitcoin', 'Ethereum', 'Lightning Network'],
    coinbase: ['Base', 'Bitcoin'], bitget: ['Bitcoin', 'BNB Smart Chain'] };
  data.marketWalletNetworks = Object.fromEntries(Object.entries(walletNames).map(([exchange, names]) => [exchange, {
    checkedAt: Math.floor(now / 1000), assets: { BTC: { names, identity: ['pair', 'englishName', 'coinType', 'spotListingDate']
      .map(key => String(data.boards[exchange].find(row => row.symbol === 'BTC')[key] || '')).join('|') } },
  }]));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH
    || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined) });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
    await context.addInitScript(token => {
      sessionStorage.setItem('fdv_server_auth_session_token_v1', token);
      window.__sockets = [];
      window.WebSocket = class {
        static OPEN = 1;
        constructor(url) {
          this.url = url; this.readyState = 1; this.sent = [];
          window.__sockets.push(this);
          setTimeout(() => {
            this.onopen?.();
            if (this.url.includes('x-push-spot.kucoin.com')) this.onmessage?.({ data: JSON.stringify({ message: 'welcome' }) });
          }, 0);
        }
        send(message) { this.sent.push(message); }
        close() { this.readyState = 3; }
      };
    }, token);
    const requests = [];
    const gateRequests = [];
    const kucoinRequests = [];
    let kucoinFailure = false;
    await context.route('https://**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        const file = path.join(__dirname, url.pathname.slice('/coin/'.length) || 'index.html');
        if (url.pathname.endsWith('/data.js')) return route.fulfill({ body: 'window.BOARD_DATA=null;', contentType: 'text/javascript' });
        return route.fulfill({ body: fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file) : '',
          contentType: file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.png') ? 'image/png' : file.endsWith('.jpg') ? 'image/jpeg' : 'text/javascript' });
      }
      const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' };
      if (url.hostname === 'coin-board-auth.dlatl20000.workers.dev' && url.pathname !== '/api/kucoin-spot') {
        const json = url.pathname === '/api/session' ? { ok: true, token, expiresAt, role: 'admin', subject: 'owner' }
          : url.pathname === '/api/market-data' ? data : {};
        return route.fulfill({ json, headers });
      }
      if (url.hostname === 'api.bybit.com' && url.searchParams.get('category') === 'spot') {
        assert.equal(route.request().headers().authorization, undefined);
        requests.push(url.pathname);
        const list = url.pathname.endsWith('instruments-info')
          ? ['BTC', 'AI', 'KOR', 'REUSED', 'AAPLX', 'HALT'].map(baseCoin => ({ baseCoin, quoteCoin: 'USDT', symbol: baseCoin + 'USDT',
              symbolId: baseCoin === 'KOR' ? 1331 : 1332,
              stTag: baseCoin === 'AI' ? '1' : '0',
              symbolType: baseCoin === 'AAPLX' ? 'xstocks' : '', status: baseCoin === 'HALT' ? 'Closed' : 'Trading' }))
          : ['BTC', 'AI', 'KOR', 'REUSED', 'AAPLX', 'HALT'].map(symbol => ({ symbol: symbol + 'USDT',
              lastPrice: ({ AI: '0.02', KOR: '0.001107' })[symbol] || '100' }));
        return route.fulfill({ json: { retCode: 0, time: Date.now(), result: { category: 'spot', list } }, headers });
      }
      if (url.hostname === 'api.gateio.ws') {
        gateRequests.push(url.pathname);
        const btc = { id: 'BTC_USDT', base: 'BTC', base_name: 'Bitcoin', quote: 'USDT', type: 'normal', trade_status: 'tradable', buy_start: 1600000000, st_tag: true };
        const pairs = [btc, { ...btc, id: 'ETH_USDT', base: 'ETH', base_name: 'Ethereum', buy_start: 1700000000,
          st_tag: false, delisting_time: Date.now() / 1000 + 86400 }, { ...btc, id: 'BTC_USDC', quote: 'USDC' },
          { ...btc, id: 'HALT_USDT', base: 'HALT', trade_status: 'untradable' },
          { ...btc, id: 'NEXT_USDT', base: 'NEXT', buy_start: Date.now() / 1000 + 3600 },
          { ...btc, id: 'AAPLX_USDT', base: 'AAPLX', base_name: 'Apple xStock' },
          { ...btc, id: 'BTC3L_USDT', base: 'BTC3L', base_name: 'BTC3L' }];
        return route.fulfill({ json: url.pathname.endsWith('currency_pairs') ? pairs
          : [{ currency_pair: 'BTC_USDT', last: '100' }, { currency_pair: 'ETH_USDT', last: '50' }], headers });
      }
      if (url.hostname === 'api.kucoin.com') throw new Error('KuCoin REST must use the protected server because public endpoints block browser CORS');
      if (url.pathname === '/api/kucoin-spot') {
        assert.match(route.request().headers().authorization, /^Bearer /);
        assert.equal(url.searchParams.get('part'), 'market');
        kucoinRequests.push('/api/v2/symbols', '/api/v1/market/allTickers', '/api/v3/currencies');
        if (kucoinFailure) return route.fulfill({ status: 503, json: {}, headers });
        const btc = { symbol: 'BTC-USDT', baseCurrency: 'BTC', quoteCurrency: 'USDT', enableTrading: true, st: true, tradingStartTime: 1600000000000 };
        const values = { '/api/v2/symbols': [btc,
          { ...btc, symbol: 'ETH-USDT', baseCurrency: 'ETH', st: false },
          { ...btc, symbol: 'REUSED-USDT', baseCurrency: 'REUSED', st: false, tradingStartTime: null },
          { ...btc, symbol: 'BTC-USDC', quoteCurrency: 'USDC' },
          { ...btc, symbol: 'HALT-USDT', baseCurrency: 'HALT', enableTrading: false },
          { ...btc, symbol: 'NEXT-USDT', baseCurrency: 'NEXT', tradingStartTime: Date.now() + 3600000 },
          { ...btc, symbol: 'BTC3L-USDT', baseCurrency: 'BTC3L' },
          { ...btc, symbol: 'AAPLX-USDT', baseCurrency: 'AAPLX' }],
          '/api/v3/currencies': ['BTC', 'ETH', 'REUSED', 'AAPLX'].map(currency => ({ currency,
            fullName: { BTC: 'Bitcoin', ETH: 'Ethereum', REUSED: 'New project', AAPLX: 'Apple xStock' }[currency] })),
          '/api/v1/market/allTickers': { time: Date.now(), ticker: ['BTC', 'ETH', 'REUSED'].map(symbol => ({ symbol: symbol + '-USDT', last: symbol === 'ETH' ? '50' : '100' })) } };
        return route.fulfill({ json: { listings: { code: '200000', data: values['/api/v2/symbols'] },
          quotes: { code: '200000', data: values['/api/v1/market/allTickers'] }, currencies: { code: '200000', data: values['/api/v3/currencies'] } }, headers });
      }
      return route.fulfill({ json: {}, headers });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(site);
    await page.waitForFunction(() => siteAuthConfirmed && data.spotMarketStatus);
    assert.deepEqual(await page.locator('#marketTable thead th').evaluateAll(headers => headers.slice(-4).map(header =>
      header.id === 'thListingDate' ? header.querySelector('#marketListingTitle').textContent : header.textContent)), ['상장일', '선물상장', '유통 정보', '시총 출처']);
    const spotRow = page.locator('#tableBody tr').filter({ has: page.locator('[data-coin-info-symbol="BTC"]') }).first();
    const originalBoard = await page.evaluate(() => state.board);
    await page.locator('.tab[data-board="upbit"]').click();
    assert.equal(await spotRow.locator('[data-wallet-network="upbit:BTC"]').textContent(), 'Bitcoin');
    const dateCell = board => spotRow.locator(`[data-listing-board="${board}"]`);
    assert.equal(await dateCell('upbit').locator('time').textContent(), '2017-10-24');
    assert.equal(await dateCell('upbit').locator('a').getAttribute('href'), data.spotListings.upbit['BTC/KRW'].url);
    await page.locator('.tab[data-board="bithumb"]').click();
    assert.equal(await spotRow.locator('[data-wallet-network="bithumb:BTC"]').textContent(), 'Bitcoin · Ethereum');
    assert.equal(await dateCell('bithumb').locator('time').textContent(), '2020-01-02');
    assert.equal(await dateCell('bithumb').locator('a').getAttribute('href'), data.spotListings.bithumb['BTC/KRW'].url);
    const domesticDateGuards = await page.evaluate(() => {
      const saved = data.spotListings.bithumb['BTC/KRW'];
      const row = data.boards.bithumb.find(row => row.symbol === 'BTC');
      const results = {};
      try {
        for (const [key, patch] of Object.entries({
          wrongId: { coinType: 'C9999' }, wrongName: { englishName: 'Other Coin' },
          badSource: { url: 'https://attacker.example/date' }, future: { date: '2099-01-01' },
          wrongClock: { at: saved.at + 86400 }, missingClock: { at: null }, negativeClock: { at: -1e100 },
        })) {
          data.spotListings.bithumb['BTC/KRW'] = { ...saved, ...patch };
          results[key] = renderSpotListingDate(row, 'bithumb', false);
        }
        results.wrongQuote = renderSpotListingDate({ ...row, pair: 'BTC/BTC' }, 'bithumb', false);
      } finally { data.spotListings.bithumb['BTC/KRW'] = saved; }
      return results;
    });
    for (const [key, value] of Object.entries(domesticDateGuards)) {
      assert.match(value, /미확인/, key); assert.doesNotMatch(value, /<a|<time/, key);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await dateCell('bithumb').locator('time').textContent(), '2020-01-02');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (process.env.SPOT_SCREENSHOT_PREFIX) await spotRow.screenshot({ path: process.env.SPOT_SCREENSHOT_PREFIX + '-bithumb-dates-390.png' });
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.locator(`.tab[data-board="${originalBoard}"]`).click();
    await page.locator('.tab[data-board="binance"]').click();
    const networks = spotRow.locator('[data-wallet-network="binance:BTC"]');
    const networkLabel = walletNames.binance.join(' · ');
    assert.equal(await networks.textContent(), networkLabel);
    assert.equal(await networks.locator('summary').count(), 0);
    assert.equal(await networks.evaluate(node => node.tagName), 'SPAN');
    await page.evaluate(() => render());
    assert.equal(await networks.textContent(), networkLabel, 'quote rerenders keep the same compact label');
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 950 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `wallet networks at ${width}px`);
      const layout = await networks.evaluate(node => {
        const style = getComputedStyle(node);
        return { whiteSpace: style.whiteSpace, lineHeight: parseFloat(style.lineHeight), height: node.clientHeight,
          width: node.clientWidth, contentWidth: node.scrollWidth };
      });
      assert.equal(layout.whiteSpace, 'nowrap');
      assert.ok(layout.height <= Math.ceil(layout.lineHeight), 'network names must stay on one line');
      if (layout.contentWidth > layout.width) {
        assert.ok(await networks.evaluate(node => { node.scrollLeft = node.scrollWidth; return node.scrollLeft > 0; }), 'long network lists stay accessible by scrolling');
        const scrollLeft = await networks.evaluate(node => node.scrollLeft);
        await page.evaluate(() => render());
        assert.equal(await networks.evaluate(node => node.scrollLeft), scrollLeft, 'quote rerenders preserve the reading position');
        await networks.evaluate(node => { node.scrollLeft = 0; });
      }
      if (process.env.SPOT_SCREENSHOT_PREFIX) await spotRow.screenshot({ path: process.env.SPOT_SCREENSHOT_PREFIX + `-networks-${width}.png` });
    }
    const networkGuards = await page.evaluate(() => {
      const row = data.boards.binance.find(row => row.symbol === 'BTC');
      const catalog = data.marketWalletNetworks.binance;
      const saved = JSON.parse(JSON.stringify(catalog));
      const results = {};
      try {
        catalog.assets.BTC.identity = 'other asset';
        results.wrongIdentity = renderMarketWalletNetworks(row, 'binance');
        Object.assign(catalog, JSON.parse(JSON.stringify(saved)));
        catalog.checkedAt = Date.now() / 1000 - 86401;
        results.expired = renderMarketWalletNetworks(row, 'binance');
        catalog.checkedAt = Date.now() / 1000 + 3600;
        results.future = renderMarketWalletNetworks(row, 'binance');
        catalog.checkedAt = saved.checkedAt;
        catalog.stale = true;
        results.stale = renderMarketWalletNetworks(row, 'binance');
        catalog.assets.BTC.names = ['<img src=x onerror=alert(1)>'];
        results.escaped = renderMarketWalletNetworks(row, 'binance');
        results.noCrossExchange = renderMarketWalletNetworks(row, 'bybit');
      } finally { data.marketWalletNetworks.binance = saved; }
      return results;
    });
    for (const key of ['wrongIdentity', 'expired', 'future', 'noCrossExchange']) assert.match(networkGuards[key], /미확인/, key);
    assert.match(networkGuards.stale, /이전 확인/);
    assert.match(networkGuards.escaped, /&lt;img/);
    assert.doesNotMatch(networkGuards.escaped, /<img/);
    await page.locator('.tab[data-board="coinbase"]').click();
    assert.equal(await spotRow.locator('[data-wallet-network="coinbase:BTC"]').textContent(), 'Base · Bitcoin');
    await page.locator(`.tab[data-board="${originalBoard}"]`).click();
    assert.deepEqual(await spotRow.locator('[data-futures-listing]').evaluateAll(nodes => nodes.map(node => node.dataset.futuresListing)), futuresExchanges);
    for (const exchange of futuresExchanges) {
      const logo = spotRow.locator(`[data-futures-listing="${exchange}"]`);
      assert.equal(await logo.getAttribute('href'), futuresLinks[exchange]);
      assert.equal(await logo.getAttribute('target'), '_blank');
      assert.equal(await logo.getAttribute('rel'), 'noopener noreferrer');
      assert.match(await logo.getAttribute('title'), new RegExp(exchange === 'coinbase' ? 'USDC Futures' : 'USDT Futures'));
    }
    const popupEvent = context.waitForEvent('page');
    await spotRow.locator('[data-futures-listing="binance"]').click();
    const popup = await popupEvent;
    await popup.waitForURL(futuresLinks.binance);
    await popup.waitForLoadState('domcontentloaded');
    assert.equal(await popup.evaluate(() => window.opener === null), true);
    await popup.close();
    assert.equal(await spotRow.locator('[data-label="선물상장"]').textContent(), '', 'only logos, no visible exchange names');
    await page.waitForFunction(() => [...document.querySelectorAll('#tableBody tr:first-child .spot-futures-logo img')].every(img => img.complete && img.naturalWidth > 0));
    const guards = await page.evaluate(() => {
      const row = { symbol: 'BTC', englishName: 'Bitcoin', exchange: 'binance' };
      const old = data.futuresListings;
      const before = renderSpotFuturesListings(row);
      data.futuresListings = { ...old, binance: { ...old.binance, observedAt: Date.now() / 1000 - 21601 },
        bybit: { ...old.bybit, observedAt: Date.now() / 1000 + 3600 } };
      const expired = renderSpotFuturesListings(row);
      data.futuresListings = { binance: { ...old.binance, assetIds: { BTC: ['unrelated-bitcoin'] } } };
      const wrongId = renderSpotFuturesListings({ ...row, marketIdentityVerified: true, coingeckoId: 'bitcoin' });
      data.futuresListings = { binance: { ...old.binance, version: 1 } };
      const mixedCache = renderSpotFuturesListings(row);
      data.futuresListings = { binance: { ...old.binance, quoteAsset: 'USDC' } };
      const wrongQuote = renderSpotFuturesListings(row);
      data.futuresListings = { binance: { ...old.binance, links: { BTC: 'https://evil.example/BTCUSDT' } } };
      const unsafeLink = renderSpotFuturesListings(row);
      data.futuresListings = { binance: { ...old.binance, assets: { '1000SATS': ['SATS (Ordinals)'] },
        links: { '1000SATS': 'https://www.binance.com/en/futures/1000SATSUSDT' } } };
      const gateSats = renderSpotFuturesListings({ symbol: 'SATS', englishName: 'SATS', exchange: 'gateio' });
      const unrelatedSats = renderSpotFuturesListings({ symbol: 'SATS', englishName: 'Another project', exchange: 'gateio' });
      data.futuresListings = old;
      return { before, expired, wrongId, mixedCache, wrongQuote, unsafeLink, gateSats, unrelatedSats, conflict: renderSpotFuturesListings({ ...row, assetIdentityConflict: true }),
        gensyn: renderSpotFuturesListings({ symbol: 'AI', englishName: 'Gensyn', exchange: 'upbit' }),
        pepe: renderSpotFuturesListings({ symbol: 'PEPE', englishName: 'Pepe', exchange: 'binance' }) };
    });
    assert.match(guards.before, /data-futures-listing="binance"/);
    assert.match(guards.expired, /data-futures-listing="binance"/);
    assert.doesNotMatch(guards.expired, /data-futures-listing="bybit"/, 'future observation clocks remain invalid');
    assert.match(guards.expired, /Last verified listing/);
    const outage = await page.evaluate(() => {
      const old = data.futuresListings;
      data.futuresListings = Object.fromEntries(Object.entries(old).map(([exchange, entry]) => [exchange,
        { ...entry, observedAt: Date.now() / 1000 - 12 * 3600 }]));
      const markup = renderSpotFuturesListings({ symbol: 'BTC', englishName: 'Bitcoin', exchange: 'upbit' });
      data.futuresListings = old;
      return markup;
    });
    assert.equal([...outage.matchAll(/data-futures-listing="/g)].length, 6, 'a stopped collector never hides last verified listings');
    assert.equal([...outage.matchAll(/data-futures-stale="true"/g)].length, 6);
    assert.match(outage, /Last verified listing · \d{4}-\d{2}-\d{2}T/);
    assert.doesNotMatch(outage, /data-futures-listing-status="delayed"/);
    assert.doesNotMatch(guards.conflict, /data-futures-listing=/);
    assert.doesNotMatch(guards.wrongId, /data-futures-listing=/);
    for (const key of ['mixedCache', 'wrongQuote', 'unsafeLink']) assert.doesNotMatch(guards[key], /data-futures-listing=/);
    assert.match(guards.gateSats, /1000SATSUSDT/);
    assert.doesNotMatch(guards.unrelatedSats, /data-futures-listing=/);
    assert.doesNotMatch(guards.gensyn, /data-futures-listing=/, 'Gensyn cannot inherit Sleepless AI listings');
    assert.match(guards.pepe, /data-futures-listing="binance"/);
    assert.match(guards.pepe, /href="https:\/\/www.binance.com\/en\/futures\/1000PEPEUSDT"/);
    if (process.env.SPOT_SCREENSHOT_PREFIX) await spotRow.screenshot({ path: process.env.SPOT_SCREENSHOT_PREFIX + '-1440.png' });
    assert.equal(requests.length, 0, 'no extra spot REST fetch before selection');
    await page.locator('.tab[data-board="bybit"]').click();
    await page.waitForFunction(() => getBoardRows('bybit').length === 4);
    assert.equal(requests.length, 2);
    assert.deepEqual(await page.locator('[data-live-product="BTCUSDT"] [data-futures-listing]').evaluateAll(nodes => nodes.map(node => node.dataset.futuresListing)), futuresExchanges, 'public spot fallback retains listing badges without per-coin requests');
    assert.deepEqual(await page.evaluate(() => getBoardRows('bybit').map(row => row.symbol)), ['BTC', 'AI', 'KOR', 'REUSED']);
    assert.equal(await page.evaluate(() => getBoardRows('bybit')[0].marketCapUsd), 1e12);
    assert.equal(await page.evaluate(() => getBoardRows('bybit')[0].capSource), 'spot_coinpaprika_asset');
    assert.match(await page.locator('#statusText').textContent(), /USDT 현물 4개/);
    const kor = page.locator('tr[data-live-product="KORUSDT"]');
    const btc = page.locator('tr[data-live-product="BTCUSDT"]');
    assert.match(await btc.locator('.supply-main').textContent(), /유통비율 90\.48%/);
    assert.equal(await page.evaluate(() => getBoardRows('bybit')[0].circulatingSupply), 19000000);
    assert.equal(await page.evaluate(() => getBoardRows('bybit')[0].totalSupply), 21000000);
    assert.equal(await kor.locator('.asset-risk-badge.delisting').textContent(), '상폐예정');
    assert.equal(await page.locator('tr[data-live-product="AIUSDT"] .asset-risk-badge.warning').textContent(), '유의(ST)');
    assert.equal(await btc.locator('.asset-risk-badge.delisting').count(), 0, 'a USDC notice cannot affect USDT');
    assert.equal(await page.locator('tr[data-live-product="REUSEDUSDT"] .asset-risk-badge.delisting').count(), 0);
    const listingHeader = page.locator('#thListingDate');
    const nativeListingSort = page.locator('#tableBody [data-market-listing-sort="native"]').first();
    await nativeListingSort.click();
    assert.equal(await listingHeader.getAttribute('aria-sort'), 'descending');
    assert.deepEqual(await page.evaluate(() => getRows().map(row => row.symbol)), ['KOR', 'BTC', 'AI', 'REUSED']);
    await nativeListingSort.press('Enter');
    assert.equal(await listingHeader.getAttribute('aria-sort'), 'ascending');
    assert.deepEqual(await page.evaluate(() => getRows().map(row => row.symbol)), ['BTC', 'KOR', 'AI', 'REUSED']);
    assert.match(await kor.locator('.cap-sub').textContent(), /참고 시총/);
    assert.match(await kor.locator('.supply-main').textContent(), /발행 시점 유통량/);
    assert.equal(await page.evaluate(() => getBoardRows('bybit').find(row => row.symbol === 'KOR').marketCapUsd), 2286666667 * 0.001107);
    assert.equal(await page.evaluate(() => getBoardRows('bybit').find(row => row.symbol === 'REUSED').marketCapUsd), null);
    await page.getByRole('button', { name: 'Sleepless AI 코인 정보 보기' }).click();
    assert.match(await page.locator('#coinInfoTitle').textContent(), /Sleepless AI/);
    await page.locator('#coinInfoCloseBtn').click();
    const freshSnapshot = await page.evaluate(() => data.generatedAt);
    await page.evaluate(() => {
      data.generatedAt -= 86400;
      render();
    });
    await page.waitForFunction(() => getBoardRows('bybit')[0].marketCapUsd === null
      && !publicSpotBoards.get('bybit').loading);
    assert.equal(await page.evaluate(() => getBoardRows('bybit')[0].circulatingSupply ?? null), null, 'stale reference supply is not presented as current');
    assert.equal(await btc.locator('.price-main').textContent(), '100 USDT', 'live price survives stale cap data');
    assert.match(await page.locator('#marketReferenceStatus').textContent(), /시총·유통량 갱신 지연/);
    assert.equal(await page.locator('#marketReferenceStatus').isVisible(), true);
    const beforeRecovery = requests.length;
    await page.evaluate(at => {
      data.generatedAt = at;
      render();
    }, freshSnapshot);
    await page.waitForFunction(() => getBoardRows('bybit')[0].marketCapUsd === 1e12
      && !publicSpotBoards.get('bybit').loading);
    assert.equal(requests.length, beforeRecovery + 2, 'a new snapshot refreshes caps without waiting five minutes or reloading');
    assert.equal(await page.locator('#marketReferenceStatus').isVisible(), false);
    assert.match(await btc.locator('.supply-main').textContent(), /유통비율 90\.48%/);
    const beforeRenders = requests.length;
    await page.evaluate(() => { render(); render(); render(); });
    assert.equal(requests.length, beforeRenders, 'unchanged snapshots keep the bulk request cooldown');
    await page.locator('#compareBoardSelect').selectOption('upbit');
    assert.deepEqual(await page.evaluate(() => getRows().map(row => row.symbol)), ['BTC']);
    assert.deepEqual(await btc.locator('[data-listing-board="bybit"] time').allTextContents(), ['2021-07-15']);
    assert.deepEqual(await btc.locator('[data-listing-board="upbit"] time').allTextContents(), ['2017-10-24']);
    await page.locator('.tab[data-board="bitget"]').click();
    await page.waitForFunction(() => window.__sockets.some(socket => socket.url.includes('ws.bitget.com') && socket.sent.length));
    assert.equal(await page.locator('#thPriceDifference').isVisible(), false);
    assert.equal(await btc.locator('.asset-risk-badge.warning').textContent(), '비트겟 유의(ST)');
    assert.deepEqual(await btc.locator('[data-listing-board="bitget"] time').allTextContents(), ['2018-07-24']);
    assert.deepEqual(await btc.locator('[data-listing-board="upbit"] time').allTextContents(), ['2017-10-24']);
    await page.evaluate(() => {
      const socket = window.__sockets.findLast(socket => socket.url.includes('ws.bitget.com'));
      socket.onmessage({ data: JSON.stringify({ arg: { instType: 'SPOT', channel: 'ticker', instId: 'BTCUSDT' },
        data: [{ instId: 'BTCUSDT', lastPr: '123.45', ts: Date.now() }] }) });
    });
    await page.waitForFunction(() => document.querySelector('[data-live-exchange="bitget"] [data-live-price-main]')?.textContent === '123.45 USDT');
    assert.equal(await page.evaluate(() => getBoardRows('bitget')[0].marketCapUsd), 1e12);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#tableBody [data-market-listing-sort="native"]').first().click();
    assert.equal(await listingHeader.getAttribute('aria-sort'), 'descending');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (process.env.SPOT_SCREENSHOT_PREFIX) await btc.screenshot({ path: process.env.SPOT_SCREENSHOT_PREFIX + '-390.png' });
    await page.setViewportSize({ width: 320, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await btc.locator('[data-futures-listing]').count(), 6);
    const logoLayout = await btc.locator('.spot-futures-logo').evaluateAll(nodes => nodes.map(node => ({x:node.getBoundingClientRect().x,y:node.getBoundingClientRect().y})));
    assert.equal(new Set(logoLayout.map(rect => rect.y)).size, 2, 'mobile logos use two compact rows');
    assert.equal(new Set(logoLayout.map(rect => rect.x)).size, 3);
    if (process.env.SPOT_SCREENSHOT_PREFIX) await btc.screenshot({ path: process.env.SPOT_SCREENSHOT_PREFIX + '-320.png' });
    assert.deepEqual(errors, []);
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.locator('.tab[data-board="gateio"]').click();
    await page.waitForFunction(() => getBoardRows('gateio').length === 2);
    assert.equal(gateRequests.length, 2, 'Gate loads two bulk endpoints, never per-coin prices');
    const gateBtc = page.locator('tr[data-live-exchange="gateio"][data-live-product="BTC_USDT"]');
    assert.equal(await page.evaluate(() => getBoardRows('gateio').find(row => row.symbol === 'BTC').marketCapUsd), 1e12);
    assert.equal(await gateBtc.locator('[data-futures-listing]').count(), 6);
    assert.ok(await gateBtc.locator('.supply-main').evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'mobile supply text wraps without hidden horizontal overflow');
    assert.match(await gateBtc.locator('.asset-risk-badge.warning').textContent(), /ST/);
    assert.match(await page.locator('tr[data-live-product="ETH_USDT"] .asset-risk-badge.delisting').textContent(), /상폐예정/);
    assert.ok(await page.locator('#baseBoardSelect option[value="gateio"]').count());
    await page.waitForFunction(() => window.__sockets.some(socket => socket.url.includes('api.gateio.ws') && socket.sent.some(value => value.includes('spot.tickers'))));
    await page.evaluate(() => {
      const socket = window.__sockets.filter(socket => socket.url.includes('api.gateio.ws')).at(-1);
      socket.onmessage({ data: JSON.stringify({ channel: 'spot.tickers', event: 'update', time_ms: Date.now(), result: { currency_pair: 'BTC_USDT', last: '110' } }) });
    });
    await page.waitForFunction(() => document.querySelector('[data-live-exchange="gateio"][data-live-product="BTC_USDT"] [data-live-price-main]')?.textContent === '110 USDT');
    if (process.env.SPOT_SCREENSHOT_PREFIX) await page.screenshot({ path: process.env.SPOT_SCREENSHOT_PREFIX + '-gateio-1440.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SPOT_SCREENSHOT_PREFIX) await gateBtc.screenshot({ path: process.env.SPOT_SCREENSHOT_PREFIX + '-gateio-390.png' });
    await page.setViewportSize({ width: 320, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.equal(await gateBtc.locator('[data-futures-listing]').count(), 6);
    if (process.env.SPOT_SCREENSHOT_PREFIX) await gateBtc.screenshot({ path: process.env.SPOT_SCREENSHOT_PREFIX + '-gateio-320.png' });
    await page.setViewportSize({ width: 1440, height: 950 });
    assert.equal(await page.locator('[data-board="kucoin"], [data-stat-board="kucoin"], option[value="kucoin"]').count(), 0);
    await page.evaluate(() => requestPublicSpotBoard('kucoin'));
    assert.equal(kucoinRequests.length, 0, 'retired KuCoin cannot start a REST request');
    assert.ok(await page.evaluate(() => window.__sockets.every(socket => !socket.url.includes('kucoin.com'))));
    await page.evaluate(() => { state.board = 'upbit'; render(); });
    assert.deepEqual(errors, []);
    console.log('PASS: Gate/Bybit/Bitget spot boards retain filters, supply, native streams and layout; KuCoin UI and requests stay removed');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
