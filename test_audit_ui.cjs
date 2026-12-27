const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const root = __dirname;
  const snapshot = require('./test_market_fixture.cjs')();
  snapshot.coinInfo.BTC = { koreanName: '비트코인', englishName: 'Bitcoin', sources: { bithumb: { description: '비트코인 소개 테스트' } }, listings: {} };
  snapshot.coinInfo.AI = { koreanName: '슬리플리스', englishName: 'Sleepless AI', sources: { bithumb: { description: '다른 코인의 소개' } }, listings: {} };
  snapshot.coinInfo.JOE = { symbol: 'JOE', koreanName: '트레이더조', englishName: 'JOE',
    sources: { bithumb: { description: 'JOE 소개 연결 테스트' } }, listings: {} };
  snapshot.coinInfo.STAMP = { symbol: 'STAMP', koreanName: '스탬프', englishName: 'STAMP',
    sources: { bithumb: { description: '거래소 문맥 소개 테스트' } }, listings: {} };
  snapshot.upbitWalletNetworks = { source: 'upbit_wallet_status', sourceUrl: 'https://upbit.com/service_center/wallet_status',
    checkedAt: Math.floor(Date.now() / 1000), stale: false, assets: {
      BTC: [{ netType: 'BTC', name: 'Bitcoin' }],
      SHELL: [{ netType: 'ETH', name: 'Ethereum' }],
      OSMO: [{ netType: 'OSMO', name: 'Osmosis' }],
      USDT: [{ netType: 'ETH', name: 'Ethereum' }, { netType: 'TRX', name: 'Tron' }, { netType: 'APT', name: 'Aptos' }, { netType: 'KAIA', name: 'Kaia' }],
      UP2: [{ netType: 'BASENET', name: 'Base' }],
    } };
  if (process.env.UPBIT_WALLET_NETWORKS_TEST_FILE) snapshot.upbitWalletNetworks =
    JSON.parse(fs.readFileSync(process.env.UPBIT_WALLET_NETWORKS_TEST_FILE, 'utf8'));
  snapshot.upbitAssetNames = {
    SHELL: { symbol: 'SHELL', koreanName: '마이쉘', englishName: 'MyShell', source: 'upbit_market_all', active: true, markets: ['BTC-SHELL', 'USDT-SHELL'] },
    FORMER: { symbol: 'FORMER', koreanName: '이전코인', englishName: 'Former Coin', source: 'upbit_market_all', active: false, markets: ['BTC-FORMER'] },
    AI: { symbol: 'AI', koreanName: '젠신', englishName: 'Gensyn', source: 'upbit_market_all', active: true, markets: ['KRW-AI'] },
    OSMO: { symbol: 'OSMO', koreanName: '오스모시스', englishName: 'Osmosis', source: 'upbit_market_all', active: true, markets: ['BTC-OSMO'] },
    MULTI: { symbol: 'MULTI', koreanName: '\ub2e4\uc911\ub9c8\ucf13', englishName: 'Multiple Markets', source: 'upbit_market_all', active: true,
      markets: ['KRW-MULTI', 'BTC-MULTI', 'USDT-MULTI', 'BTC-MULTI', 'KRW-OTHER'] },
    USDTONLY: { symbol: 'USDTONLY', koreanName: '\ud14c\ub354\ub9c8\ucf13', englishName: 'USDT Only', source: 'upbit_market_all', active: true, markets: ['USDT-USDTONLY'] },
    OTHERQUOTE: { symbol: 'OTHERQUOTE', koreanName: '\uae30\ud0c0\ub9c8\ucf13', englishName: 'Other Quote', source: 'upbit_market_all', active: true, markets: ['USDC-OTHERQUOTE'] },
  };
  snapshot.upbitAuditMarket = {
    SHELL: { symbol: 'SHELL', source: 'upbit_audit_market', supply: { value: 1000, field: 'circulating_supply',
      provider: 'coin_market_cap', baseDate: '2026-10-30', checkedAt: 1793422000 },
      price: { market: 'BTC-SHELL', quote: 'BTC', value: 0.000001, priceKrw: 100, conversionMarket: 'KRW-BTC',
        conversionPrice: 100000000, checkedAt: 1793422000, tradeAt: 1793421999000, conversionTradeAt: 1793421998000 } },
  };
  snapshot.spotListings = { upbit: {
    'BTC/KRW': { date: '2020-01-02', url: 'https://www.upbit.com/service_center/notice?id=123' },
    'BTC/USDT': { date: '2025-01-02', url: 'https://www.upbit.com/service_center/notice?id=128' },
    'ETH/KRW': { date: '2023-06-07', url: 'https://www.upbit.com/service_center/notice?id=129' },
    'ETH/BTC': { date: '2019-01-02', url: 'https://www.upbit.com/service_center/notice?id=130' },
    'SOL/BTC': { date: '2024-01-02', url: 'https://www.upbit.com/service_center/notice?id=131' },
    'SHELL/KRW': { date: '2020-03-04', url: 'https://www.upbit.com/service_center/notice?id=124' },
    'SHELL/BTC': { date: '2021-04-05', url: 'https://www.upbit.com/service_center/notice?id=125' },
    'OSMO/BTC': { date: '2020-04-05', url: 'https://www.upbit.com/service_center/notice?id=127' },
    'SHELL/USDT': { date: '2022-05-06', url: 'https://www.upbit.com/service_center/notice?id=126', basis: 'announcement' },
  } };
  if (process.env.UPBIT_AUDIT_MARKET_TEST_FILE) Object.assign(snapshot.upbitAuditMarket,
    JSON.parse(fs.readFileSync(process.env.UPBIT_AUDIT_MARKET_TEST_FILE, 'utf8')));
  snapshot.upbitAuditMarket.OSMO ||= { symbol: 'OSMO', source: 'upbit_audit_market', supply: { value: 973272894 },
    price: { market: 'BTC-OSMO', quote: 'BTC', value: 0.00000064, priceKrw: 66.5, conversionMarket: 'KRW-BTC',
      conversionPrice: 103906250, checkedAt: Math.floor(Date.now() / 1000) } };
  for (const exchange of ['bithumb', 'coinbase', 'binance']) snapshot.boards[exchange].push({
    exchange, symbol: 'OSMO', koreanName: '오스모시스', englishName: 'Osmosis', name: '오스모시스',
    pair: `OSMO/${exchange === 'bithumb' ? 'KRW' : exchange === 'coinbase' ? 'USD' : 'USDT'}`,
    priceKrw: exchange === 'bithumb' ? 80 : null, priceUsd: exchange === 'coinbase' ? 0.05 : 0.04,
    marketCapUsd: 25000000, marketCapKrw: 33750000000, capSource: 'synthetic_test',
    comparisonPriceAt: Date.now(),
  });
  if (process.env.UPBIT_ASSET_NAMES_TEST_FILE) Object.assign(snapshot.upbitAssetNames,
    JSON.parse(fs.readFileSync(process.env.UPBIT_ASSET_NAMES_TEST_FILE, 'utf8')));
  const make = (month, rows) => ({ reportId: `upbit_asset_report_${month}`, rows,
    publishedLabel: month === '202610' ? '2026년 10월 발행' : '2026년 7월 발행',
    referenceAt: month === '202610' ? '2026-10-01T00:00:00+09:00' : '2026-07-01T00:00:00+09:00',
    referenceLabel: month === '202610' ? '2026년 9월 30일 24시' : '2026년 6월 30일 24시',
    sourceUrl: `https://static.upbit.com/reports/upbit_asset_report_${month}.pdf` });
  const old = snapshot.upbitAudit.rows.map(row => [...row]);
  old.find(row => row[1] === 'BTC').splice(2, 3, '173,911', '174,046', '100.08%');
  old.find(row => row[1] === 'ETH').splice(2, 3, '2,338,007', '2,342,336', '100.19%');
  old.push([old.length + 1, 'REMOVED', '100', '100', '100%'], [old.length + 2, 'ZERO', '0', '0', '100%']);
  old.push([old.length + 1, 'SHELL', '10', '10', '100%'], [old.length + 2, 'FORMER', '10', '10', '100%']);
  old.push([old.length + 1, 'OSMO', '580193', '580217', '100%']);
  const current = old.filter(row => row[1] !== 'REMOVED').map(row => [...row]);
  current.find(row => row[1] === 'BTC').splice(2, 3, '175,473', '175,580', '100.06%');
  current.find(row => row[1] === 'ETH').splice(2, 3, '2,266,575', '2,269,441', '100.13%');
  current.find(row => row[1] === 'ZERO').splice(2, 3, '2', '2', '100%');
  current.push([current.length + 1, 'NEWASSET', '5', '5', '100%']);
  const reports = process.env.AUDIT_REPORTS_TEST_FILE ? JSON.parse(fs.readFileSync(process.env.AUDIT_REPORTS_TEST_FILE, 'utf8'))
    : [make('202610', current), make('202607', old)];
  snapshot.upbitAuditReports = reports; snapshot.upbitAudit = reports[0];
  const warningFlag = { type: 'warning', label: '유의', detail: '거래소 유의종목', url: 'https://upbit.com/service_center/notice' };
  for (const board of ['upbit', 'bithumb']) for (const row of snapshot.boards[board]) row.riskFlags = [];
  snapshot.boards.upbit.find(row => row.symbol === 'BTC').riskFlags = [warningFlag];
  snapshot.upbitAssetNames.SHELL.riskFlags = [warningFlag];
  snapshot.upbitAssetNames.FORMER.riskFlags = [warningFlag];
  snapshot.boards.bithumb.find(row => row.symbol === 'ETH').riskFlags = [
    { type: 'delisting', label: '상폐예정', detail: '빗썸 거래지원 종료 예정', url: 'https://feed.bithumb.com/notice/1' }];
  const auditNow = Math.floor(Date.now() / 1000);
  snapshot.boards.bithumb.find(row => row.symbol === 'BTC').coinType = 'C0101';
  snapshot.spotListings.bithumb = {
    'BTC/KRW': { date: '2020-01-02', at: 1577890800, url: 'https://gw.bithumb.com/exchange/v1/comn/intro',
      source: 'bithumb_market_open', coinType: 'C0101', englishName: 'Bitcoin' },
    'ETH/KRW': { date: '2021-03-04', url: 'https://feed.bithumb.com/notice/123' },
    'USDT/KRW': { date: '2099-01-01', url: 'https://feed.bithumb.com/notice/124' },
  };
  snapshot.boards.bithumb.find(row => row.symbol === 'ETH').coinType = 'C0102';
  snapshot.boards.bithumb.push({ symbol: 'USDT', coinType: 'C0866', pair: 'USDT/KRW', englishName: 'Tether', name: '테더',
    priceKrw: 1350, circulatingSupply: 100000000000, totalSupply: 100000000000 });
  snapshot.bithumbAudit = { source: 'bithumb_internal_supply', assets: {
    BTC: { coinType: 'C0101', symbol: 'BTC', englishName: 'Bitcoin', quantity: '49491', changeRate: '-0.02',
      sourceAt: auditNow - 140, checkedAt: auditNow, networksCheckedAt: auditNow,
      networks: [{ key: 'N0101', name: 'Bitcoin', deposit: true, withdraw: true }] },
    ETH: { coinType: 'C0102', symbol: 'ETH', englishName: 'Ethereum', quantity: '0', changeRate: '0',
      sourceAt: auditNow - 140, checkedAt: auditNow, networksCheckedAt: auditNow,
      networks: [{ key: 'N0102', name: 'Ethereum', deposit: true, withdraw: false }] },
    USDT: { coinType: 'C0866', symbol: 'USDT', englishName: 'Tether', networksCheckedAt: auditNow,
      networks: ['Tron', 'Ethereum', 'Kaia', 'Aptos'].map((name, index) => ({ key: 'N010' + (index + 1), name, deposit: true, withdraw: index !== 0 })) },
  } };
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
    .replace('window.SERVER_AUTH_API_BASE =', `window.BOARD_DATA=${JSON.stringify(snapshot)};\nwindow.SERVER_AUTH_API_BASE =`);
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://local').pathname;
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep) || (!file.endsWith('data.js') && !fs.existsSync(file))) return res.writeHead(404).end();
    res.setHeader('Content-Type', file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript');
    res.end(file.endsWith('index.html') ? require('./security-policy.cjs').withScriptPolicy(html) : file.endsWith('data.js') ? `window.BOARD_DATA=${JSON.stringify(snapshot)};` : fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH
    || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined) });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(() => {
      window.__auditSockets = [];
      window.WebSocket = class {
        static OPEN = 1; static CONNECTING = 0; static CLOSED = 3;
        constructor(url) { this.url = url; this.readyState = 0; this.sent = []; window.__auditSockets.push(this);
          queueMicrotask(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.(); } }); }
        send(value) { this.sent.push(value); }
        close() { this.readyState = 3; this.onclose?.(); }
      };
    });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const coinRequests = [];
    const introductionRequests = [];
    let introductionFailure = false;
    const bithumbRequests = [];
    let bithumbFailure = false;
    const auditCorrections = new Map();
    let auditSaveFailure = false;
    let auditReadFailure = false, auditReadGate = null;
    const coinPosts = [
      { id: 'audit-btc-news', title: '비트코인 뉴스 테스트', body: '뉴스 본문 테스트', source: 'coinness', createdAt: Date.now() },
      { id: 'audit-btc-issue', title: '비트코인 이슈 테스트', body: '이슈 본문 테스트', createdAt: Date.now() },
    ];
    await page.route('https://**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/audit-adjustments') {
        const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' };
        if (route.request().method() === 'PUT') {
          if (auditSaveFailure) return route.fulfill({ status: 503, json: { error: 'unavailable' }, headers });
          const body = route.request().postDataJSON(), records = auditCorrections.get(body.reportId) || {};
          if ((records[body.symbol]?.revision || '') !== body.expectedRevision)
            return route.fulfill({ status: 409, json: { error: 'audit_adjustment_conflict' }, headers });
          const source = reports.find(report => report.reportId === body.reportId).rows.find(row => row[1] === body.symbol);
          const normalize = require('./audit-report.js').decimal;
          const adjustment = { ledgerQuantity: body.ledgerQuantity === normalize(source[2]) ? null : body.ledgerQuantity,
            blockchainQuantity: body.blockchainQuantity === normalize(source[3]) ? null : body.blockchainQuantity,
            revision: crypto.randomUUID(), updatedAt: Date.now() };
          records[body.symbol] = adjustment; auditCorrections.set(body.reportId, records);
          return route.fulfill({ json: { reportId: body.reportId, symbol: body.symbol, adjustment }, headers });
        }
        const reportId = url.searchParams.get('reportId');
        if (auditReadFailure) return route.fulfill({ status: 503, json: { error: 'unavailable' }, headers });
        const adjustments = structuredClone(auditCorrections.get(reportId) || {});
        if (auditReadGate) { const gate = auditReadGate; auditReadGate = null; await gate; }
        return route.fulfill({ json: { reportId, adjustments }, headers });
      }
      if (url.pathname === '/api/bithumb-audit') {
        const coins = url.searchParams.get('coins').split(','); bithumbRequests.push(coins);
        assert.ok(coins.length <= 10);
        await new Promise(resolve => setTimeout(resolve, 150));
        if (bithumbFailure) return route.fulfill({ status: 503, json: { error: 'unavailable' }, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } });
        return route.fulfill({ json: { source: 'bithumb_internal_supply', assets: Object.fromEntries(Object.entries(snapshot.bithumbAudit.assets)
          .filter(([, value]) => coins.includes(value.coinType)).map(([symbol, value]) => [symbol, symbol === 'BTC' ? { ...value, quantity: '50000', sourceAt: auditNow - 30 } : value])) },
          headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } });
      }
      if (url.pathname.startsWith('/api/coin-issues')) {
        const asset = url.searchParams.get('asset'), section = url.searchParams.get('section') || 'all';
        coinRequests.push({ asset, section });
        const rows = asset === 'BTC:bitcoin' ? coinPosts.filter(post => section === 'all' || section === (post.source === 'coinness' ? 'news' : 'issues')) : [];
        const id = url.pathname.split('/')[3];
        return route.fulfill({ json: id ? { post: rows.find(post => post.id === id) } : {
          items: rows.map(({ body, ...post }) => post), includedPosts: rows, total: rows.length, page: 1,
        }, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } });
      }
      if (url.pathname === '/api/coin-info') {
        const symbol = url.searchParams.get('symbol'); introductionRequests.push(symbol);
        return route.fulfill({ status: introductionFailure ? 503 : 200, json: introductionFailure ? { error: 'unavailable' } : {
          symbol, info: snapshot.coinInfo[symbol], generatedAt: snapshot.generatedAt,
        }, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } });
      }
      const data = url.pathname === '/api/session' ? { authenticated: true, role: 'admin' }
        : url.pathname === '/api/market-data' ? snapshot : url.pathname === '/api/news' ? { items: [] }
          : url.pathname === '/api/board/posts' ? { posts: [] } : url.pathname === '/api/board/categories' ? { categories: [] } : {};
      return route.fulfill({ json: data, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } });
    });
    await page.goto(origin);
    await page.waitForFunction(() => !document.body.classList.contains('locked'));
    await page.waitForFunction(() => data.upbitAuditReports?.length === 2);
    await page.locator('#resourcesMenuBtn').click();
    await page.locator('[data-resource-view="audit"]').first().click();
    await page.waitForSelector('#auditReportSelect');
    assert.equal(await page.locator('#auditReportSelect').inputValue(), reports[0].reportId);
    assert.equal(await page.locator('#auditComparisonSelect').inputValue(), reports[1].reportId);
    assert.equal(await page.locator('#auditReportSelect option:checked').textContent(), '2026년 3분기');
    assert.equal(await page.locator('#auditComparisonSelect option:checked').textContent(), '2026년 2분기');
    const marketTab = value => page.locator(`[data-audit-market="${value}"]`);
    const chooseMarket = async value => { await marketTab(value).click(); assert.equal(await marketTab(value).getAttribute('aria-pressed'), 'true'); };
    assert.equal(await marketTab('KRW').getAttribute('aria-pressed'), 'true', 'first audit view defaults to KRW instead of mixing markets');
    assert.equal(await page.locator('tr[data-audit-symbol="SHELL"]').count(), 0);
    const migration = await page.evaluate(() => {
      const current = getCurrentAppHistoryState();
      applyAppHistoryState({ ...current, upbitAuditMarketFilter: 'all', auditMarketTabsVersion: undefined });
      const legacy = upbitAuditMarketFilter;
      applyAppHistoryState({ ...current, upbitAuditMarketFilter: 'all', auditMarketTabsVersion: 1 });
      return { legacy, explicitAll: upbitAuditMarketFilter };
    });
    assert.deepEqual(migration, { legacy: 'KRW', explicitAll: 'all' });
    await chooseMarket('all');
    const coinButton = symbol => page.locator(`[data-audit-symbol="${symbol}"] [data-audit-coin-info]`);
    await page.locator('#auditSearchForm input').fill('BTC');
    const btcDate = page.locator('[data-audit-listing-pair="BTC/KRW"]');
    assert.match(await btcDate.textContent(), /원화 상장일 2020-01-02/);
    assert.equal(await btcDate.locator('a').getAttribute('href'), snapshot.spotListings.upbit['BTC/KRW'].url);
    assert.equal(await btcDate.locator('a').getAttribute('rel'), 'noopener noreferrer');
    const dateGuards = await page.evaluate(() => {
      const saved = data.spotListings;
      const render = () => renderUpbitAuditListingDates({ symbol: 'TEST', listed: true, marketQuotes: ['BTC'] });
      const results = {};
      try {
        for (const [key, entry] of Object.entries({
          future: { date: '2099-01-01' }, invalid: { date: '2026-02-30' },
          badTime: { date: '2020-01-01', at: 'invalid' }, futureTime: { date: '2020-01-01', at: Date.now() / 1000 + 3600 },
          badSource: { date: '2020-01-01', url: 'https://attacker.example/notice?id=1' },
        })) {
          data.spotListings = { upbit: { 'TEST/BTC': { url: 'https://www.upbit.com/service_center/notice?id=123', ...entry } } };
          results[key] = render();
        }
        data.spotListings = { upbit: { 'TEST/KRW': { date: '2020-01-01', url: 'https://www.upbit.com/service_center/notice?id=123' } } };
        results.otherQuote = render();
        results.inactive = renderUpbitAuditListingDates({ symbol: 'TEST', listed: false, marketQuotes: ['KRW'] });
      } finally { data.spotListings = saved; }
      return results;
    });
    for (const [key, value] of Object.entries(dateGuards)) {
      assert.match(value, /미확인/, key);
      assert.doesNotMatch(value, /<a|<time/, key);
    }
    await coinButton('BTC').click();
    assert.equal(await page.locator('#coinInfoModal').isVisible(), true);
    assert.match(await page.locator('#coinInfoBody').textContent(), /비트코인 소개 테스트/);
    await page.locator('#coinNewsTab').click();
    await page.waitForFunction(() => document.querySelector('#coinIssuesPanel').textContent.includes('비트코인 뉴스 테스트'));
    await page.locator('#coinIssuesTab').click();
    await page.waitForFunction(() => document.querySelector('#coinIssuesPanel').textContent.includes('비트코인 이슈 테스트'));
    await page.locator('#coinInfoCloseBtn').click();
    assert.equal(await page.locator('#auditSearchForm input').inputValue(), 'BTC');
    assert.equal(await page.locator('#auditReportSelect').inputValue(), reports[0].reportId);
    assert.equal(await page.evaluate(() => state.viewMode), 'audit');
    await page.evaluate(() => { data.detailsPartial = true; data.coinInfo.BTC = { symbol: 'BTC', englishName: 'Bitcoin', koreanName: '비트코인', identityOnly: true }; });
    await coinButton('BTC').focus();
    await coinButton('BTC').press('Enter');
    await page.waitForFunction(() => document.querySelector('#coinInfoBody').textContent.includes('비트코인 소개 테스트'));
    await page.locator('#coinInfoCloseBtn').click();
    await page.evaluate(() => { data.detailsPartial = false; });
    await page.evaluate(() => {
      data.detailsPartial = true;
      data.coinInfo.JOE = { symbol: 'JOE', koreanName: '트레이더조', englishName: 'JOE', identityOnly: true };
      data.upbitAssetNames.JOE = { symbol: 'JOE', koreanName: '조', englishName: 'Joe', source: 'upbit_market_all',
        active: true, markets: ['BTC-JOE', 'USDT-JOE'] };
      data.upbitAuditMarket.JOE = { symbol: 'JOE', englishName: 'Joe', source: 'upbit_audit_market',
        cap: { valueKrw: 1000000000, source: 'upbit_cmc', baseDate: new Date().toISOString().slice(0, 10),
          checkedAt: Math.floor(Date.now() / 1000), url: 'https://ccx.upbit.com/coin-infos/api/v1/digital-assets?currency=JOE&language=ko' } };
      data.upbitAuditReports[0].rows.push([9999, 'JOE', '100', '101', '101%']);
      state.board = 'binance';
    });
    assert.equal(await page.evaluate(() => window.BlockscopeCoinDetailCache.write('intro:JOE', comparisonCacheOwner(),
      { symbol: 'JOE', generatedAt: data.snapshotVersion || data.generatedAt, info: { englishName: 'Unrelated Project' } },
      Date.now(), Date.now() + 3600000, () => true)), true);
    await page.locator('#auditSearchForm input').fill('JOE');
    assert.match(await page.locator('[data-audit-symbol="JOE"] [data-audit-cap]').innerText(), /10억원/);
    await coinButton('JOE').click();
    await page.waitForFunction(() => document.querySelector('#coinInfoBody').textContent.includes('JOE 소개 연결 테스트'), null, { timeout: 5000 });
    assert.equal(introductionRequests.filter(symbol => symbol === 'JOE').length, 1, 'an invalid cached identity falls back to one per-coin request');
    assert.match(await page.locator('#coinInfoTitle').textContent(), /조/);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await page.locator('#coinInfoModal').evaluate(modal => modal.scrollWidth <= modal.clientWidth + 1), true);
      if (process.env.AUDIT_SCREENSHOT_PREFIX) await page.locator('#coinInfoModal').screenshot({ path: `${process.env.AUDIT_SCREENSHOT_PREFIX}-joe-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#coinInfoCloseBtn').click();
    await coinButton('JOE').click();
    assert.match(await page.locator('#coinInfoBody').textContent(), /JOE 소개 연결 테스트/, 'a verified introduction reopens immediately');
    await page.locator('#coinInfoCloseBtn').click();
    await page.waitForFunction(() => !coinIntroductionRequests.has('JOE'));
    introductionFailure = true;
    await page.evaluate(async () => {
      await window.BlockscopeCoinDetailCache.removePrefix(comparisonCacheOwner(), 'intro:JOE');
      data.coinInfo.JOE = { symbol: 'JOE', englishName: 'JOE', koreanName: '트레이더조', identityOnly: true };
    });
    await coinButton('JOE').click();
    await page.locator('[data-coin-intro-retry]').waitFor();
    introductionFailure = false;
    await page.locator('[data-coin-intro-retry]').click();
    await page.waitForFunction(() => document.querySelector('#coinInfoBody').textContent.includes('JOE 소개 연결 테스트'), null, { timeout: 5000 });
    await page.locator('#coinInfoCloseBtn').click();
    await page.evaluate(() => openCoinInfo('STAMP', { symbol: 'STAMP', englishName: 'STAMP', koreanName: '스탬프',
      exchange: 'upbit', coinInfoContext: 'audit' }));
    await page.waitForFunction(() => document.querySelector('#coinInfoBody').textContent.includes('거래소 문맥 소개 테스트'), null, { timeout: 5000 });
    await page.locator('#coinInfoCloseBtn').click();
    await page.evaluate(() => {
      delete data.upbitAssetNames.JOE;
      data.upbitAuditReports[0].rows = data.upbitAuditReports[0].rows.filter(row => row[1] !== 'JOE');
      data.detailsPartial = false;
    });
    await page.locator('#auditSearchForm input').fill('AI');
    await coinButton('AI').click();
    assert.match(await page.locator('#coinInfoTitle').textContent(), /젠신/);
    assert.doesNotMatch(await page.locator('#coinInfoBody').textContent(), /다른 코인의 소개/);
    await page.locator('#coinIssuesTab').click();
    await page.waitForFunction(() => !coinIssuesView.loading);
    assert.equal(await page.evaluate(() => coinIssuesView.asset), 'AI:gensyn');
    assert.equal(coinRequests.some(item => item.asset === 'AI:sleeplessai'), false);
    await page.locator('#coinInfoCloseBtn').click();
    await page.locator('#auditSearchForm input').fill('SHELL');
    const shellDates = await page.locator('[data-audit-symbol="SHELL"] .audit-listing-date').allTextContents();
    assert.deepEqual(shellDates, ['BTC 상장일 2021-04-05', 'USDT 상장 공지일 2022-05-06']);
    assert.equal(await page.locator('[data-audit-listing-pair="SHELL/KRW"]').count(), 0, 'do not show a quote that is not currently listed');
    await coinButton('SHELL').focus();
    await coinButton('SHELL').press('Space');
    assert.match(await page.locator('#coinInfoTitle').textContent(), /마이쉘/);
    await page.locator('#coinInfoCloseBtn').click();
    await page.locator('[data-audit-filter="report"]').click();
    await page.locator('#auditSearchForm input').fill('FORMER');
    await coinButton('FORMER').click();
    assert.match(await page.locator('#coinInfoTitle').textContent(), /이전코인/);
    await page.locator('#coinInfoCloseBtn').click();
    await page.locator('[data-audit-filter="listed"]').click();
    await page.locator('#auditSearchForm input').fill('');
    async function assertAuditFits() {
      const layout = await page.locator('.audit-table-wrap').evaluate(wrap => {
        const table = wrap.querySelector('table'), clip = wrap.getBoundingClientRect();
        const row = table.querySelector('tbody tr'), cells = [...row.querySelectorAll('td')];
        const overflow = [];
        for (const cell of [...table.querySelectorAll('th'), ...cells]) {
          const bounds = cell.getBoundingClientRect();
          const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
          for (let node; (node = walker.nextNode());) {
            if (!node.textContent.trim() || !node.parentElement.getClientRects().length) continue;
            const range = document.createRange(); range.selectNodeContents(node);
            for (const rect of range.getClientRects()) if (rect.width > 0 && (rect.right > bounds.right + 1 || rect.left < bounds.left - 1)) {
              overflow.push(node.textContent.trim().slice(0, 80)); break;
            }
          }
        }
        return { width: innerWidth, wrap: wrap.clientWidth, scroll: wrap.scrollWidth, right: clip.right,
          tableRight: table.getBoundingClientRect().right, lastRight: cells.at(-1).getBoundingClientRect().right, overflow };
      });
      assert.ok(layout.scroll <= layout.wrap + 1, 'audit columns must fit the panel: ' + JSON.stringify(layout));
      assert.ok(layout.tableRight <= layout.right + 1 && layout.lastRight <= layout.right + 1, 'the last audit column is visible');
      assert.deepEqual(layout.overflow, [], 'audit text must wrap inside its own cell at ' + layout.width + 'px');
    }
    await page.locator('#auditSearchForm input').fill('BTC');
    for (const comparison of [reports[1].reportId, 'none']) {
      await page.locator('#auditComparisonSelect').selectOption(comparison);
      await page.locator('.audit-table tbody tr').evaluate(row => {
        row.querySelector('.audit-no').textContent = '595';
        row.querySelector('.audit-quantity strong').textContent = '123,456,789,012,345,678,901,234,567,890';
        row.querySelector('[data-audit-value] span').textContent = '분산원장 × 참조 가격 · 긴 보유가치 평가 설명';
      });
      for (const width of [2182, 1920, 1440, 1280, 1100, 1024, 821, 820, 390, 320]) {
        await page.setViewportSize({width,height:1000});
        await assertAuditFits();
        if (process.env.AUDIT_SCREENSHOT_PREFIX && [2182,1280,390,320].includes(width)) {
          await page.locator('.audit-table-wrap').screenshot({path:`${process.env.AUDIT_SCREENSHOT_PREFIX}-fit-${comparison === 'none' ? 'single' : 'compare'}-${width}.png`});
        }
      }
      await page.setViewportSize({width:2182,height:1200});
      await page.evaluate(() => {document.body.style.zoom = '1.5';});
      await assertAuditFits();
      if (process.env.AUDIT_SCREENSHOT_PREFIX) await page.locator('.audit-table-wrap').screenshot({path:`${process.env.AUDIT_SCREENSHOT_PREFIX}-zoom-${comparison === 'none' ? 'single' : 'compare'}.png`});
      await page.evaluate(() => {document.body.style.zoom = '';});
    }
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('#auditComparisonSelect').selectOption(reports[1].reportId);
    await page.locator('#auditSearchForm input').fill('');
    const networkGuards = await page.evaluate(() => {
      const previous = data.upbitWalletNetworks;
      const result = { multi: renderUpbitWalletNetworks('USDT'), exact: renderUpbitWalletNetworks('UP2'),
        collision: renderUpbitWalletNetworks('UP'), missing: renderUpbitWalletNetworks('UNKNOWN') };
      try {
        data.upbitWalletNetworks = { ...previous, stale: true };
        result.stale = renderUpbitWalletNetworks('BTC');
        data.upbitWalletNetworks = { ...previous, checkedAt: Math.floor(Date.now() / 1000) - 86401 };
        result.expired = renderUpbitWalletNetworks('BTC');
        data.upbitWalletNetworks = { ...previous, source: 'representative_chain_guess' };
        result.untrusted = renderUpbitWalletNetworks('BTC');
      } finally { data.upbitWalletNetworks = previous; }
      return result;
    });
    for (const name of ['Ethereum', 'Tron', 'Aptos', 'Kaia']) assert.ok(networkGuards.multi.includes(name));
    assert.ok(networkGuards.exact.includes('Base'));
    for (const key of ['collision', 'missing', 'expired', 'untrusted']) assert.ok(networkGuards[key].includes('미확인'));
    assert.ok(networkGuards.stale.includes('이전 확인'));
    const shownSymbols = () => page.locator('tr[data-audit-symbol]').evaluateAll(rows => rows.map(row => row.dataset.auditSymbol));
    await page.evaluate(() => { upbitAuditPage = 2; renderAuditPanel(); });
    await chooseMarket('KRW');
    assert.equal(await page.evaluate(() => upbitAuditPage), 1);
    assert.ok((await shownSymbols()).includes('BTC'));
    assert.ok(!(await shownSymbols()).includes('OSMO'), 'a Bithumb KRW reference price cannot turn an Upbit BTC listing into a KRW listing');
    await page.locator('#auditSearchForm input').fill('MULTI');
    assert.deepEqual(await shownSymbols(), ['MULTI']);
    assert.equal(await page.locator('tr[data-audit-symbol="MULTI"]').getAttribute('data-audit-market-group'), 'KRW');
    assert.match(await page.locator('tr[data-audit-symbol="MULTI"] .audit-coin').innerText(), /원화 \(KRW\)/);
    assert.doesNotMatch(await page.locator('tr[data-audit-symbol="MULTI"] .audit-coin').innerText(), /BTC\/KRW\/USDT|KRW\/BTC\/USDT/);
    assert.match(await page.locator('tr[data-audit-symbol="MULTI"] .audit-coin > span[title]').getAttribute('title'), /KRW \/ BTC \/ USDT/);
    await page.locator('#auditSearchForm input').fill('');
    await chooseMarket('BTC');
    await marketTab('KRW').focus(); await marketTab('KRW').press('Enter');
    assert.equal(await marketTab('KRW').getAttribute('aria-pressed'), 'true');
    await marketTab('BTC').focus(); await marketTab('BTC').press('Space');
    assert.equal(await marketTab('BTC').getAttribute('aria-pressed'), 'true');
    assert.equal(await marketTab('BTC').evaluate(button => document.activeElement === button), true);
    assert.deepEqual((await shownSymbols()).sort(), ['OSMO', 'SHELL']);
    assert.equal(await page.locator('tr[data-audit-symbol="MULTI"]').count(), 0, 'KRW/BTC dual-listed assets belong only to the KRW group');
    await page.locator('#auditSearchForm input').fill('마이쉘');
    assert.deepEqual(await shownSymbols(), ['SHELL']);
    assert.match(await page.locator('[data-audit-networks="SHELL"]').innerText(), /Ethereum/);
    assert.equal(await page.locator('[data-audit-networks="SHELL"] a').getAttribute('href'), 'https://upbit.com/service_center/wallet_status');
    await page.locator('#auditSearchForm input').fill('');
    assert.equal((await shownSymbols()).length, 2, 'clearing search restores the selected market, not every market');
    await chooseMarket('USDT');
    assert.deepEqual((await shownSymbols()).sort(), ['USDTONLY']);
    await page.evaluate(() => setViewMode('ranking'));
    await page.goBack();
    assert.equal(await marketTab('USDT').getAttribute('aria-pressed'), 'true');
    await page.goForward();
    assert.equal(await page.evaluate(() => state.viewMode), 'ranking');
    await page.goBack();
    await page.reload(); await page.waitForSelector('[data-audit-market]');
    assert.equal(await marketTab('USDT').getAttribute('aria-pressed'), 'true');
    await chooseMarket('other');
    assert.deepEqual(await shownSymbols(), ['OTHERQUOTE']);
    await chooseMarket('unknown');
    assert.equal((await shownSymbols()).length, 0);
    await page.locator('[data-audit-filter="report"]').click();
    if (!process.env.AUDIT_REPORTS_TEST_FILE) {
      assert.ok((await shownSymbols()).includes('FORMER'), 'delisted assets remain separate from current native markets');
    }
    const classifications = await page.evaluate(() => ({
      inactive: getUpbitAuditMarketQuotes('FORMER', { pair: 'FORMER/KRW' }),
      suffix: getUpbitAuditMarketQuotes('MULTI'),
      fallback: getUpbitAuditMarketQuotes('BTC', data.boards.upbit.find(row => row.symbol === 'BTC')),
    }));
    assert.deepEqual(classifications, { inactive: [], suffix: ['KRW', 'BTC', 'USDT'], fallback: ['KRW'] });
    assert.deepEqual(await page.evaluate(() => [[], ['KRW'], ['BTC'], ['BTC', 'KRW', 'USDT'], ['BTC', 'USDT'], ['USDT', 'USDC'], ['USDC']].map(getUpbitAuditMarketGroup)),
      ['unknown', 'KRW', 'BTC', 'KRW', 'BTC', 'USDT', 'other']);
    await chooseMarket('all');
    const allCount = await marketTab('all').evaluate(button => Number(button.textContent.match(/· ([\d,]+)개/)[1].replaceAll(',', '')));
    const counts = await page.locator('[data-audit-market]:not([data-audit-market="all"])').evaluateAll(buttons => buttons.map(button => Number(button.textContent.match(/· ([\d,]+)개/)[1].replaceAll(',', ''))));
    assert.equal(counts.reduce((sum, count) => sum + count, 0), allCount, 'exclusive group totals sum to all report assets, including other pages');
    await page.locator('[data-audit-filter="listed"]').click();
    await chooseMarket('all');
    await page.locator('#auditSearchForm input').fill('오스모시스');
    assert.match(await page.locator('[data-audit-networks="OSMO"]').innerText(), /Osmosis/);
    assert.match(await page.locator('[data-audit-price]').innerText(), /80원.*빗썸/s);
    const oldValue = await page.locator('[data-audit-value] strong').innerText();
    await page.evaluate(() => window.__auditSockets.filter(socket => socket.readyState === 1 && socket.url.includes('pubwss.bithumb.com')).at(-1)
      .onmessage({ data: JSON.stringify({ type: 'ticker', content: { symbol: 'OSMO_KRW', closePrice: '81' } }) }));
    await page.waitForFunction(() => document.querySelector('[data-audit-price]').textContent.includes('81원'));
    assert.notEqual(await page.locator('[data-audit-value] strong').innerText(), oldValue, 'holding value follows the live reference price');
    const selections = await page.evaluate(() => {
      const identity = { symbol: 'OSMO', englishName: 'Osmosis', koreanName: '오스모시스' };
      priceDifferenceFx = { rate: 1400, source: 'currency-converter.live', frequency: 'intraday', asOf: Date.now(), stale: false };
      Object.assign(priceDifferenceUsdt, { priceUsd: 0.98, comparisonPriceAt: Date.now() });
      const bithumb = data.boards.bithumb.find(row => row.symbol === 'OSMO');
      const coinbase = data.boards.coinbase.find(row => row.symbol === 'OSMO');
      coinbase.priceUsd = .05;
      const results = [auditReferencePrice(identity)];
      bithumb.englishName = 'Unrelated Project';
      results.push(auditReferencePrice(identity));
      coinbase.priceUsd = null;
      results.push(auditReferencePrice(identity));
      const binance = data.boards.binance.find(row => row.symbol === 'OSMO');
      binance.priceUsd = null;
      results.push(enrichUpbitAuditRow({ ...identity, blockchainQuantity: '580217' }));
      Object.assign(bithumb, { englishName: 'Osmosis', priceKrw: 80, livePriceUpdatedAt: 0, comparisonPriceAt: Date.now() - 180000 });
      Object.assign(coinbase, { priceUsd: .05, comparisonPriceAt: Date.now() });
      results.push(auditReferencePrice(identity));
      bithumb.comparisonPriceAt = Date.now();
      data.boards.bithumb.push({ ...bithumb }); resetComparisonIdentityCache();
      results.push(auditReferencePrice(identity));
      data.boards.bithumb.pop(); resetComparisonIdentityCache();
      data.boards.upbit.push({ ...bithumb, exchange: 'upbit', priceKrw: 82 }); resetComparisonIdentityCache();
      results.push(auditReferencePrice(identity));
      data.boards.upbit.pop(); resetComparisonIdentityCache();
      coinbase.priceUsd = null; bithumb.comparisonPriceAt = Date.now() - 180000;
      results.push(auditReferencePrice(identity));
      Object.assign(coinbase, { priceUsd: .05, comparisonPriceAt: Date.now() });
      bithumb.comparisonPriceAt = Date.now();
      binance.priceUsd = .04; syncLivePriceStream(); refreshAuditPriceCells();
      return results.map(result => result && ({ price: result.priceKrw, label: result.priceLabel }));
    });
    assert.match(selections[0].label, /빗썸/);
    assert.equal(selections[1].price, 70); assert.match(selections[1].label, /코인베이스/);
    assert.ok(Math.abs(selections[2].price - 54.88) < 1e-9); assert.match(selections[2].label, /바이낸스/);
    assert.equal(selections[3].price, snapshot.upbitAuditMarket.OSMO.price.priceKrw); assert.match(selections[3].label, /BTC 원화 환산/);
    assert.match(selections[4].label, /코인베이스/, 'fresh alternative beats an expired preferred quote');
    assert.match(selections[5].label, /코인베이스/, 'ambiguous duplicate identities are rejected');
    assert.equal(selections[6].price, 82); assert.match(selections[6].label, /업비트/);
    assert.match(selections[7].label, /갱신 지연/, 'old values must not be promoted to live quotes');
    const capGuards = await page.evaluate(() => {
      const identity = { symbol: 'OSMO', englishName: 'Osmosis', koreanName: '오스모시스' };
      const native = auditReferenceMarketCap(identity);
      const source = data.boards.bithumb.find(row => row.symbol === 'OSMO');
      const previous = { ...source };
      source.capSource = 'spot_coinmarketcap_reported';
      const approximate = renderAuditMarketCap(auditReferenceMarketCap(identity));
      source.marketCapKrw = null;
      const usdOnly = auditReferenceMarketCap(identity);
      source.marketCapUsd = null;
      const missing = auditReferenceMarketCap({ symbol: 'SHELL', englishName: 'MyShell' });
      Object.assign(source, previous);
      data.boards.bithumb.push({ ...source, symbol: 'SHELL', pair: 'SHELL/KRW', englishName: 'Unrelated Shell' }); resetComparisonIdentityCache();
      const collision = auditReferenceMarketCap({ symbol: 'SHELL', englishName: 'MyShell' });
      data.boards.bithumb.pop(); resetComparisonIdentityCache();
      const before = data.generatedAt;
      data.generatedAt = Math.floor(Date.now() / 1000) - 3600;
      const stale = auditReferenceMarketCap(identity);
      data.generatedAt = before;
      return { native, approximate, usdOnly, missing, collision, stale };
    });
    assert.equal(capGuards.native.marketCapKrw, 33750000000, 'use the existing circulating market cap, never issued supply times reference price');
    assert.match(capGuards.native.marketCapDetail, /빗썸/);
    assert.match(capGuards.approximate, /약 .*참고 시총/s);
    assert.equal(capGuards.usdOnly.marketCapKrw, 33750000000);
    assert.equal(capGuards.missing.marketCapKrw, null);
    assert.equal(capGuards.collision.marketCapKrw, null, 'matching only a ticker cannot transfer another asset market cap');
    assert.equal(capGuards.stale.marketCapKrw, 33750000000, 'stale source caps stay visible');
    assert.equal(capGuards.stale.marketCapStale, true);
    const officialCaps = await page.evaluate(() => {
      const symbol = 'CAPTEST', identity = { symbol, englishName: 'Official Cap Asset' };
      const official = { ...identity, source: 'upbit_market_all', active: true, markets: ['BTC-CAPTEST'] };
      data.upbitAssetNames[symbol] = official;
      const record = { ...identity, source: 'upbit_audit_market', cap: { valueKrw: 1350000, source: 'upbit_cmc',
        baseDate: new Date().toISOString().slice(0, 10), checkedAt: Math.floor(Date.now() / 1000),
        url: 'https://ccx.upbit.com/coin-infos/api/v1/digital-assets?currency=CAPTEST&language=ko' } };
      data.upbitAuditMarket[symbol] = record;
      const results = { valid: auditReferenceMarketCap(identity) };
      record.capError = true; results.old = auditReferenceMarketCap(identity); delete record.capError;
      results.collision = auditReferenceMarketCap({ symbol, englishName: 'Unrelated Asset' });
      record.cap.checkedAt += 3600; results.future = auditReferenceMarketCap(identity); record.cap.checkedAt -= 3600;
      const url = record.cap.url;
      record.cap.url = url.replace('currency=CAPTEST', 'currency=OTHER'); results.wrongCurrency = auditReferenceMarketCap(identity);
      record.cap.url = 'https://attacker.example/cap'; results.wrongSource = auditReferenceMarketCap(identity); record.cap.url = url;
      record.englishName = 'Other Project'; results.wrongCatalog = auditReferenceMarketCap(identity); record.englishName = identity.englishName;
      record.cap.baseDate = '2099-01-01'; results.futureDate = auditReferenceMarketCap(identity);
      record.cap.baseDate = '2020-01-01'; results.oldDate = auditReferenceMarketCap(identity);
      delete data.upbitAuditMarket[symbol]; delete data.upbitAssetNames[symbol];
      data.boards.kucoin ||= [];
      data.boards.kucoin.push({ symbol, englishName: identity.englishName, pair: 'CAPTEST/USDT', marketCapUsd: 1000 });
      resetComparisonIdentityCache(); results.retired = auditReferenceMarketCap(identity);
      data.boards.kucoin.pop(); resetComparisonIdentityCache();
      priceDifferenceAdditionalRows.gateio ||= [];
      priceDifferenceAdditionalRows.gateio.push({ symbol, englishName: identity.englishName, pair: 'CAPTEST/USDT', marketCapUsd: 1000 });
      resetComparisonIdentityCache(); results.extra = auditReferenceMarketCap(identity);
      priceDifferenceAdditionalRows.gateio.pop(); resetComparisonIdentityCache();
      return results;
    });
    assert.equal(officialCaps.valid.marketCapKrw, 1350000);
    assert.match(officialCaps.valid.marketCapDetail, /업비트 공식 정보/);
    for (const key of ['collision', 'future', 'futureDate', 'wrongCurrency', 'wrongSource', 'wrongCatalog']) assert.equal(officialCaps[key].marketCapKrw, null, key);
    assert.equal(officialCaps.old.marketCapKrw, 1350000);
    assert.equal(officialCaps.old.marketCapStale, true);
    assert.equal(officialCaps.oldDate.marketCapStale, true, 'old provider dates are not relabeled fresh by a new fetch');
    assert.equal(officialCaps.retired.marketCapUsd, null, 'removed KuCoin cannot supply fallback market caps');
    assert.equal(officialCaps.extra.marketCapUsd, 1000, 'identity-verified additional spot exchanges can fill missing caps');
    assert.ok(await page.evaluate(() => ['bithumb', 'coinbase', 'binance'].every(exchange => priceDifferenceSockets.has(exchange))));
    await page.locator('#auditSearchForm input').fill('');
    const mapped = await page.evaluate(() => {
      const rows = [
        { symbol: 'SHELL', name: 'MyShell', englishName: 'MyShell' },
        { symbol: 'SHELL', name: 'Unrelated Shell', englishName: 'Unrelated Shell' },
        { symbol: 'AI', name: 'Sleepless AI', englishName: 'Sleepless AI' },
        { symbol: 'FOO', name: 'Other Project', englishName: 'Other Project' },
      ];
      normalizeKoreanAssetNames({ boards: { binance: rows }, upbitAssetNames: { ...data.upbitAssetNames,
        FOO: { symbol: 'FOO', koreanName: '공식푸', englishName: 'FOO', source: 'upbit_market_all' } } });
      return rows.map(row => row.name);
    });
    assert.deepEqual(mapped, ['마이쉘', 'Unrelated Shell', 'Sleepless AI', 'Other Project']);
    for (const query of ['마이쉘', '마이 쉘', 'myshell', 'shell']) {
      await page.locator('#auditSearchForm input').fill(query);
      assert.equal(await page.locator('.audit-table tbody tr').count(), 1);
      assert.match(await page.locator('.audit-table tbody tr').innerText(), /마이쉘/);
    }
    await page.locator('[data-audit-filter="report"]').click();
    await page.locator('#auditSearchForm input').fill('마이쉘');
    assert.equal(await page.locator('.audit-table tbody tr').count(), 1);
    const financial = page.locator('.audit-table tbody tr .audit-market');
    assert.match(await financial.nth(0).innerText(), /1,000|1천/);
    if (!process.env.AUDIT_REPORTS_TEST_FILE) assert.match(await financial.nth(1).innerText(), /1(?:\.00)?%/);
    assert.match(await financial.nth(2).innerText(), /100원.*BTC 원화 환산/s);
    assert.match(await financial.nth(2).getAttribute('title'), /BTC-SHELL.*KRW-BTC/s);
    assert.match(await financial.nth(0).getAttribute('title'), /2026-10-30/);
    await page.evaluate(() => { data.upbitAuditMarket.SHELL.priceError = true; renderAuditPanel(); });
    assert.match(await page.locator('.audit-table tbody tr').innerText(), /이전 시세/);
    await page.evaluate(() => { delete data.upbitAuditMarket.SHELL; renderAuditPanel(); });
    assert.equal(await page.locator('.audit-table tbody tr .audit-market strong').first().innerText(), '-', 'name metadata never invents supply or price');
    if (!process.env.AUDIT_REPORTS_TEST_FILE) {
      await page.locator('#auditSearchForm input').fill('이전코인');
      assert.equal(await page.locator('.audit-table tbody tr').count(), 1);
      await page.locator('[data-audit-filter="listed"]').click();
      assert.equal(await page.locator('.audit-table tbody tr').count(), 0, 'historical names do not claim current listing');
    }
    await page.locator('[data-audit-filter="listed"]').click();
    await page.locator('#auditSearchForm input').fill('BTC');
    assert.match(await page.locator('[data-audit-change="BTC"]').innerText(), /\+1,534개.*\+0\.88%/s);
    assert.match(await page.locator('.audit-ledger-change').innerText(), /\+1,562개/);
    assert.equal(await page.locator('.audit-source-link').getAttribute('href'), reports[0].sourceUrl);
    if (process.env.AUDIT_REPORTS_TEST_FILE) assert.match(await page.locator('.audit-summary').innerText(), /819개/);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      for (const selector of ['#auditReportSelect', '#auditComparisonSelect', '.audit-market-tabs']) {
        const box = await page.locator(selector).boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
      }
      if (width < 820) {
        assert.ok((await page.locator('[data-audit-change="BTC"] strong').boundingBox()).width > 150);
        assert.ok((await page.locator('.audit-coin').last().boundingBox()).width > 150);
      }
      await coinButton('BTC').click();
      assert.equal(await page.locator('#coinInfoModal').isVisible(), true);
      await page.locator('#coinNewsTab').click();
      await page.waitForFunction(() => document.querySelector('#coinIssuesPanel').textContent.includes('비트코인 뉴스 테스트'));
      if (process.env.AUDIT_SCREENSHOT_PREFIX) await page.locator('#coinInfoModal').screenshot({ path: `${process.env.AUDIT_SCREENSHOT_PREFIX}-coin-info-${width}.png` });
      await page.locator('#coinInfoCloseBtn').click();
      if (process.env.AUDIT_SCREENSHOT_PREFIX) {
        await chooseMarket('BTC');
        await page.locator('#auditSearchForm input').fill('오스모시스');
        await page.screenshot({ path: `${process.env.AUDIT_SCREENSHOT_PREFIX}-${width}.png`, fullPage: true });
        await chooseMarket('all');
        await page.locator('#auditSearchForm input').fill('BTC');
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#auditSearchForm input').fill('ETH');
    assert.match(await page.locator('[data-audit-change="ETH"]').innerText(), /-72,895개.*-3\.11%/s);
    await page.locator('#auditSearchForm input').fill('');
    await page.locator('[data-audit-filter="increase"]').click();
    assert.equal(await page.locator('.audit-change .audit-change-value.decrease').count(), 0);
    await page.locator('[data-audit-filter="decrease"]').click();
    await page.locator('#auditSearchForm input').fill('ETH');
    assert.ok(await page.locator('[data-audit-change="ETH"]').count());
    await page.locator('[data-audit-sort="change"]').click();
    await page.locator('[data-audit-sort="change"]').click();
    assert.equal(await page.locator('[data-audit-sort="change"]').getAttribute('class'), 'audit-column-sort');
    if (!process.env.AUDIT_REPORTS_TEST_FILE) {
      await page.locator('#auditSearchForm input').fill('');
      await page.locator('[data-audit-filter="unmatched"]').click();
      assert.match(await page.locator('[data-audit-change="NEWASSET"]').innerText(), /신규 수록/);
      assert.match(await page.locator('[data-audit-change="REMOVED"]').innerText(), /이번 보고서 미수록/);
      await page.locator('[data-audit-filter="report"]').click();
      await page.locator('#auditSearchForm input').fill('ZERO');
      assert.match(await page.locator('[data-audit-change="ZERO"]').innerText(), /\+2개.*비율 계산 불가/s);
      assert.doesNotMatch(await page.locator('.audit-shell').innerText(), /Infinity|NaN/);
    }
    await page.locator('#auditSearchForm input').fill('BTC');
    await page.locator('#auditReportSelect').selectOption(reports[1].reportId);
    assert.equal(await page.locator('#auditComparisonSelect').isDisabled(), true);
    assert.equal(await page.locator('[data-audit-change]').count(), 0);
    assert.match(await page.locator('.audit-table tbody tr').innerText(), /174,046/);
    assert.equal(await page.locator('.audit-source-link').getAttribute('href'), reports[1].sourceUrl);
    await page.reload(); await page.waitForSelector('#auditReportSelect');
    assert.equal(await page.locator('#auditReportSelect').inputValue(), reports[1].reportId);
    assert.equal(await marketTab('all').getAttribute('aria-pressed'), 'true', 'an explicit new All selection survives reload');
    await page.locator('#auditReportSelect').selectOption(reports[0].reportId);
    await page.locator('#auditComparisonSelect').selectOption('none');
    assert.equal(await page.locator('[data-audit-change]').count(), 0);
    // Manual quantities are report-scoped, explicitly marked and independent of official data.
    async function testManualCorrections() {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#auditComparisonSelect').selectOption(reports[1].reportId);
    await upbitRisk.uncheck(); await chooseMarket('all');
    await page.locator('[data-audit-filter="listed"]').click();
    await page.locator('#auditSearchForm input').fill('BTC');
    const btcRow = () => page.locator('[data-audit-symbol="BTC"]');
    const officialBeforeEdit = JSON.stringify(reports);
    const beforeEdit = await page.evaluate(() => ({ ...upbitAuditVisibleRows.find(row => row.symbol === 'BTC') }));
    await page.evaluate(() => { upbitAuditVisibleRows.find(row => row.symbol === 'BTC').priceKrw = 1; });
    await page.locator('[data-audit-edit="BTC"]').click();
    await page.locator('#auditLedgerInput').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.getElementById('auditLedgerInput').disabled);
    assert.equal(await page.evaluate(() => auditQuantityEditor.model.priceKrw), beforeEdit.priceKrw,
      'the edit preview resolves the latest cached price instead of a stale table model');
    let releaseAuditRead;
    auditReadGate = new Promise(resolve => { releaseAuditRead = resolve; });
    const pendingAuditRead = page.waitForRequest(request => request.url().includes('/api/audit-adjustments?'));
    await page.evaluate(() => { void requestAuditAdjustments(upbitAuditData.reportId, true); });
    await pendingAuditRead;
    await page.locator('#auditLedgerInput').fill('200000');
    assert.equal(await page.locator('#auditQuantityRatio').textContent(), '87.79%');
    await page.locator('#auditQuantitySave').click();
    await page.waitForFunction(() => !document.getElementById('auditQuantityDialog').open);
    releaseAuditRead();
    await page.waitForFunction(() => !auditAdjustmentCache.get(upbitAuditData.reportId).pending);
    assert.equal(await btcRow().locator('[data-audit-ledger] strong').first().innerText(), '200,000');
    assert.equal(await btcRow().locator('[data-audit-ledger] .audit-modified').innerText(), '수정됨');
    assert.equal(await btcRow().locator('[data-audit-blockchain] .audit-modified').count(), 0);
    assert.match(await btcRow().locator('.audit-ledger-change').innerText(), /\+26,089개/);
    assert.equal(await btcRow().locator('.audit-ratio strong').innerText(), '87.79%');
    assert.equal(await page.evaluate(() => upbitAuditVisibleRows.find(row => row.symbol === 'BTC').holdingValueKrw), beforeEdit.holdingValueKrw,
      'editing A cannot invent a change in independently reported B or its valuation');
    await page.locator('[data-audit-edit="BTC"]').click();
    await page.waitForFunction(() => !document.getElementById('auditBlockchainInput').disabled);
    await page.locator('#auditBlockchainInput').fill('200000.25');
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await page.locator('#auditQuantityDialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1));
      if (process.env.AUDIT_SCREENSHOT_PREFIX) await page.screenshot({ path: `${process.env.AUDIT_SCREENSHOT_PREFIX}-edit-${width}.png`, fullPage: true });
    }
    await page.locator('#auditQuantitySave').click();
    await page.waitForFunction(() => !document.getElementById('auditQuantityDialog').open);
    const changed = await page.evaluate(() => ({ ...upbitAuditVisibleRows.find(row => row.symbol === 'BTC') }));
    assert.equal(changed.holdingQuantity, 200000.25); assert.equal(changed.holdingValueKrw, 200000.25 * changed.priceKrw);
    assert.equal(changed.change.delta, '25954.25'); assert.equal(changed.ledgerChange.delta, '26089');
    assert.equal(changed.supplyShare, changed.totalSupply ? 200000.25 / changed.totalSupply * 100 : null);
    await page.reload(); await page.waitForSelector('[data-audit-edit="BTC"]');
    await page.locator('#auditSearchForm input').fill('BTC');
    await page.waitForFunction(() => upbitAuditVisibleRows.find(row => row.symbol === 'BTC')?.blockchainQuantity === '200,000.25');
    await page.evaluate(() => { siteSessionRole = 'member'; renderAuditPanel(); });
    assert.equal(await page.locator('[data-audit-edit]').count(), 0, 'only an admin sees editing controls');
    await page.evaluate(() => { siteSessionRole = 'admin'; renderAuditPanel(); });
    auditReadFailure = true;
    await page.locator('[data-audit-edit="BTC"]').click();
    await page.waitForFunction(() => document.getElementById('auditQuantityMessage').textContent.includes('수정값을 확인하지 못했습니다'));
    assert.equal(await page.locator('#auditQuantitySave').isDisabled(), true, 'failed reads cannot enable blind overwrites');
    await page.locator('#auditQuantityDialog [data-audit-edit-close]').first().click();
    auditReadFailure = false;
    await page.locator('[data-audit-edit="BTC"]').click();
    await page.waitForFunction(() => !document.getElementById('auditLedgerInput').disabled);
    await page.locator('#auditLedgerInput').fill('-1'); await page.locator('#auditQuantitySave').click();
    assert.match(await page.locator('#auditQuantityMessage').innerText(), /0 이상/);
    auditSaveFailure = true;
    await page.locator('#auditLedgerInput').fill('300000'); await page.locator('#auditQuantitySave').click();
    await page.waitForFunction(() => document.getElementById('auditQuantityMessage').textContent.includes('저장을 확인하지 못했습니다'));
    assert.equal(await page.locator('#auditLedgerInput').inputValue(), '300000');
    assert.equal(await btcRow().locator('[data-audit-ledger] strong').first().innerText(), '200,000');
    auditSaveFailure = false;
    const records = auditCorrections.get(reports[0].reportId);
    records.BTC = { ...records.BTC, ledgerQuantity: '250000', revision: crypto.randomUUID() };
    await page.locator('#auditQuantitySave').click();
    await page.waitForFunction(() => document.getElementById('auditQuantityMessage').textContent.includes('다른 창에서 수정'));
    assert.equal(await page.locator('#auditQuantitySave').isDisabled(), true);
    await page.locator('#auditQuantityDialog [data-audit-edit-close]').first().click();
    await page.locator('[data-audit-edit="BTC"]').click();
    await page.waitForFunction(() => !document.getElementById('auditLedgerInput').disabled);
    assert.equal(await page.locator('#auditLedgerInput').inputValue(), '250000');
    await page.locator('#auditQuantityReset').click();
    await page.waitForFunction(() => !document.getElementById('auditQuantityDialog').open);
    assert.equal(await btcRow().locator('[data-audit-ledger] strong').first().innerText(), '175,473');
    assert.equal(await btcRow().locator('.audit-modified').count(), 0);
    assert.equal(JSON.stringify(reports), officialBeforeEdit);
    assert.equal(await page.evaluate(() => upbitAuditVisibleRows.find(row => row.symbol === 'BTC').holdingValueKrw), beforeEdit.holdingValueKrw);
    }
    assert.deepEqual(errors, []);
    await page.waitForFunction(() => window.__auditSockets.some(socket => socket.readyState === 1));
    assert.equal(await page.evaluate(() => {
      setViewMode('ranking');
      return window.__auditSockets.filter(socket => socket.readyState === 1).length;
    }), 0, 'navigation releases audit connections synchronously, before timers can run');
    await page.locator('#resourcesMenuBtn').click();
    await page.locator('[data-resource-view="audit"]').first().click();
    await page.waitForFunction(() => window.__auditSockets.some(socket => socket.readyState === 1));
    await page.locator('#resourcesMenuBtn').click();
    await page.locator('[data-resource-view="ranking"]').first().click();
    assert.equal(await page.evaluate(() => [...window.__auditSockets].filter(socket => socket.readyState === 1).length), 0, 'audit subscriptions stop on navigation');
    await page.locator('#resourcesMenuBtn').click();
    await page.locator('[data-resource-view="audit"]').first().click();
    await page.locator('[data-audit-filter="listed"]').click();
    await chooseMarket('all');
    await page.locator('#auditSearchForm input').fill('');
    await page.locator('[data-audit-sort="cap"]').click();
    assert.equal(await page.locator('tr[data-audit-symbol]').first().getAttribute('data-audit-symbol'), 'BTC');
    assert.equal(await page.locator('[data-audit-sort="cap"]').locator('..').getAttribute('aria-sort'), 'descending');
    await page.locator('[data-audit-sort="cap"]').click();
    assert.equal(await page.locator('tr[data-audit-symbol]').first().getAttribute('data-audit-symbol'), 'OSMO');
    assert.equal(await page.locator('[data-audit-sort="cap"]').locator('..').getAttribute('aria-sort'), 'ascending');
    await page.locator('[data-audit-page="2"]').click();
    assert.equal(await page.locator('tr[data-audit-symbol] [data-audit-cap] strong').last().innerText(), '미확인');
    await page.reload(); await page.waitForSelector('[data-audit-sort="cap"]');
    assert.equal(await page.evaluate(() => upbitAuditSort), 'cap-asc');
    await chooseMarket('BTC');
    assert.deepEqual(await shownSymbols(), ['OSMO', 'SHELL']);
    assert.match(await page.locator('[data-audit-symbol="OSMO"] [data-audit-cap]').innerText(), /337\.5억원/);
    assert.match(await page.locator('[data-audit-symbol="SHELL"] [data-audit-cap]').innerText(), /미확인/);
    const dateSort = page.locator('[data-audit-sort="listing"]');
    assert.equal(await dateSort.locator('..').locator('..').locator('th').nth(2).textContent(), '상장일', 'listing column follows coin');
    assert.equal(await page.locator('[data-audit-symbol="SHELL"] [data-audit-listing] time').textContent(), '2021-04-05');
    assert.equal(await page.locator('[data-audit-symbol="SHELL"] .audit-coin .audit-listing-date').count(), 0, 'avoid duplicating the date below the coin');
    await dateSort.click();
    assert.deepEqual(await shownSymbols(), ['SHELL', 'OSMO']);
    assert.equal(await dateSort.locator('..').getAttribute('aria-sort'), 'descending');
    await dateSort.press('Enter');
    assert.deepEqual(await shownSymbols(), ['OSMO', 'SHELL']);
    assert.equal(await dateSort.locator('..').getAttribute('aria-sort'), 'ascending');
    await page.reload(); await page.waitForSelector('[data-audit-listing]');
    assert.equal(await page.evaluate(() => upbitAuditSort), 'listing-asc');
    await page.evaluate(() => { window.__savedOsmoDate = data.spotListings.upbit['OSMO/BTC']; delete data.spotListings.upbit['OSMO/BTC']; renderAuditPanel(); });
    assert.deepEqual(await shownSymbols(), ['SHELL', 'OSMO'], 'missing dates stay last in ascending order');
    await dateSort.click();
    assert.deepEqual(await shownSymbols(), ['SHELL', 'OSMO'], 'missing dates stay last in descending order');
    await page.evaluate(() => { data.spotListings.upbit['OSMO/BTC'] = window.__savedOsmoDate; delete window.__savedOsmoDate; upbitAuditPage = 2; });
    await dateSort.click();
    assert.equal(await page.evaluate(() => upbitAuditPage), 1, 'a new date sort resets pagination');
    for (const comparison of [reports[1].reportId, 'none']) {
      await page.locator('#auditComparisonSelect').selectOption(comparison);
      for (const width of [2182, 1440, 1280, 1024, 821, 820, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await assertAuditFits();
        if (width <= 820) {
          assert.equal(await page.locator('#auditListingSortSelect').isVisible(), true);
          await page.locator('#auditListingSortSelect').selectOption('listing-desc');
          assert.deepEqual(await shownSymbols(), ['SHELL', 'OSMO']);
          await page.locator('#auditListingSortSelect').selectOption('listing-asc');
          assert.deepEqual(await shownSymbols(), ['OSMO', 'SHELL']);
        }
        if (process.env.AUDIT_SCREENSHOT_PREFIX && [1280, 390].includes(width)) {
          await page.screenshot({ path: `${process.env.AUDIT_SCREENSHOT_PREFIX}-listing-${comparison === 'none' ? 'single' : 'compare'}-${width}.png`, fullPage: true });
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await chooseMarket('KRW');
    assert.deepEqual((await shownSymbols()).slice(0, 2), ['BTC', 'ETH'], 'ascending KRW dates do not reuse earlier BTC listings');
    assert.match(await dateSort.getAttribute('title'), /원화 마켓/);
    assert.equal(await page.locator('.audit-table thead th').nth(2).textContent(), '상장일 ↑');
    assert.equal(await page.locator('[data-audit-symbol="BTC"] [data-audit-listing] time').textContent(), '2020-01-02');
    assert.equal(await page.locator('[data-audit-symbol="ETH"] [data-audit-listing] time').textContent(), '2023-06-07');
    assert.equal(await page.locator('[data-audit-symbol="ETH"] [data-audit-listing] a').getAttribute('href'), snapshot.spotListings.upbit['ETH/KRW'].url);
    assert.equal(await page.locator('[data-audit-symbol="SOL"] [data-audit-listing] time').count(), 0, 'a BTC listing never fills a missing KRW date');
    assert.equal(await page.locator('[data-audit-symbol="BTC"] .audit-coin .audit-listing-date').count(), 0);
    await dateSort.click();
    assert.deepEqual((await shownSymbols()).slice(0, 2), ['ETH', 'BTC'], 'latest KRW listing first, unknown dates last');
    await page.reload(); await page.waitForSelector('[data-audit-listing]');
    assert.equal(await page.evaluate(() => upbitAuditMarketFilter), 'KRW');
    assert.equal(await page.evaluate(() => upbitAuditSort), 'listing-desc');
    assert.deepEqual((await shownSymbols()).slice(0, 2), ['ETH', 'BTC']);
    await page.locator('[data-audit-page="2"]').click();
    await dateSort.click();
    assert.equal(await page.evaluate(() => upbitAuditPage), 1);
    assert.deepEqual((await shownSymbols()).slice(0, 2), ['BTC', 'ETH']);
    for (const comparison of [reports[1].reportId, 'none']) {
      await page.locator('#auditComparisonSelect').selectOption(comparison);
      for (const width of [2182, 1440, 1280, 1024, 821, 820, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await assertAuditFits();
        if (width <= 820) {
          assert.equal(await page.locator('#auditListingSortSelect').getAttribute('aria-label'), '원화 상장일 정렬');
          await page.locator('#auditListingSortSelect').selectOption('listing-desc');
          assert.deepEqual((await shownSymbols()).slice(0, 2), ['ETH', 'BTC']);
          await page.locator('#auditListingSortSelect').selectOption('listing-asc');
          assert.deepEqual((await shownSymbols()).slice(0, 2), ['BTC', 'ETH']);
        }
        if (process.env.AUDIT_SCREENSHOT_PREFIX && [1280, 390].includes(width)) {
          await page.screenshot({ path: `${process.env.AUDIT_SCREENSHOT_PREFIX}-krw-listing-${comparison === 'none' ? 'single' : 'compare'}-${width}.png`, fullPage: true });
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    const gapSort = page.locator('[data-audit-sort="gap"]');
    const gapDates = {
      'NEAR/KRW': { date: '2024-03-01', url: 'https://www.upbit.com/service_center/notice?id=132' },
      'NEAR/BTC': { date: '2024-02-28', url: 'https://www.upbit.com/service_center/notice?id=133' },
      'MULTI/KRW': { date: '2021-01-01', url: 'https://www.upbit.com/service_center/notice?id=134' },
      'MULTI/BTC': { date: '2021-01-01', url: 'https://www.upbit.com/service_center/notice?id=134' },
      'AI/KRW': { date: '2020-01-01', url: 'https://www.upbit.com/service_center/notice?id=135' },
      'AI/BTC': { date: '2021-01-01', url: 'https://www.upbit.com/service_center/notice?id=136' },
    };
    const installGapDates = () => page.evaluate(dates => { Object.assign(data.spotListings.upbit, dates); renderAuditPanel(); }, gapDates);
    await installGapDates();
    assert.equal(await page.locator('.audit-table thead th').nth(3).textContent(), 'BTC→원화');
    assert.match(await page.locator('[data-audit-symbol="NEAR"] [data-audit-gap]').innerText(), /2일 후/);
    const nearBtcDate = page.locator('[data-audit-symbol="NEAR"] [data-audit-gap] .audit-btc-date');
    assert.match(await nearBtcDate.innerText(), /BTC 상장일\s+2024-02-28/);
    assert.equal(await nearBtcDate.locator('time').getAttribute('datetime'), '2024-02-28');
    assert.equal(await nearBtcDate.locator('a').getAttribute('href'), gapDates['NEAR/BTC'].url);
    assert.match(await page.locator('[data-audit-symbol="ETH"] [data-audit-gap]').innerText(), /1,617일 후/);
    assert.equal(await page.locator('[data-audit-symbol="MULTI"] [data-audit-gap]').innerText(), '-');
    assert.match(await page.locator('[data-audit-symbol="MULTI"] [data-audit-gap] span').last().getAttribute('title'), /같은 날/);
    assert.equal(await page.locator('[data-audit-symbol="AI"] [data-audit-gap]').innerText(), '-');
    await gapSort.click();
    assert.deepEqual((await shownSymbols()).slice(0, 2), ['ETH', 'NEAR']);
    await gapSort.press('Enter');
    assert.deepEqual((await shownSymbols()).slice(0, 2), ['NEAR', 'ETH']);
    await page.reload(); await page.waitForSelector('[data-audit-gap]');
    assert.equal(await page.evaluate(() => upbitAuditSort), 'gap-asc');
    await installGapDates();
    assert.deepEqual((await shownSymbols()).slice(0, 2), ['NEAR', 'ETH']);
    assert.equal(await nearBtcDate.locator('time').textContent(), '2024-02-28', 'BTC date remains visible after reload and sorting');
    const precision = await page.evaluate(() => {
      const row = upbitAuditVisibleRows.find(item => item.symbol === 'NEAR');
      data.spotListings.upbit['NEAR/BTC'].basis = 'announcement';
      const announcement = renderUpbitAuditListingGap(row);
      data.spotListings.upbit['NEAR/BTC'].basis = 'symbol_start';
      const symbolStart = upbitAuditListingGap(row);
      delete data.spotListings.upbit['NEAR/BTC'].basis;
      return { announcement, symbolStart };
    });
    assert.match(precision.announcement, /공지 기준/);
    assert.match(precision.announcement, /BTC 공지일/);
    assert.match(precision.announcement, /datetime="2024-02-28"/);
    assert.equal(precision.symbolStart.days, null, 'symbol reopening is not the initial BTC listing');
    await page.locator('[data-audit-page="2"]').click();
    await gapSort.click();
    assert.equal(await page.evaluate(() => upbitAuditPage), 1);
    for (const comparison of [reports[1].reportId, 'none']) {
      await page.locator('#auditComparisonSelect').selectOption(comparison);
      for (const width of [2182, 1440, 1280, 1024, 821, 820, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await assertAuditFits();
        if (width <= 820) {
          await page.locator('#auditGapSortSelect').selectOption('gap-asc');
          assert.deepEqual((await shownSymbols()).slice(0, 2), ['NEAR', 'ETH']);
          assert.equal(await nearBtcDate.locator('time').isVisible(), true);
          await page.locator('#auditGapSortSelect').selectOption('gap-desc');
          assert.deepEqual((await shownSymbols()).slice(0, 2), ['ETH', 'NEAR']);
        }
        if (process.env.AUDIT_SCREENSHOT_PREFIX && [1280, 390].includes(width)) {
          await page.locator('.audit-table').scrollIntoViewIfNeeded();
          await page.screenshot({ path: `${process.env.AUDIT_SCREENSHOT_PREFIX}-krw-gap-${comparison === 'none' ? 'single' : 'compare'}-${width}.png` });
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await chooseMarket('USDT');
    assert.equal(await page.evaluate(() => upbitAuditSort), 'report', 'hidden listing sorts do not remain active on other markets');
    assert.equal(await dateSort.count(), 0);
    await chooseMarket('BTC');
    await page.locator('#auditComparisonSelect').selectOption(reports[1].reportId);
    await page.locator('[data-audit-exchange="bithumb"]').click();
    const bithumbRow = symbol => page.locator(`[data-bithumb-audit-symbol="${symbol}"]`);
    assert.match(await bithumbRow('BTC').locator('.audit-listing-date').textContent(), /원화 상장일 2020-01-02/);
    assert.equal(await bithumbRow('BTC').locator('.audit-listing-date a').getAttribute('href'), snapshot.spotListings.bithumb['BTC/KRW'].url);
    assert.match(await bithumbRow('BTC').locator('.audit-listing-date a').getAttribute('title'), /공식 마켓 거래개시/);
    assert.equal(await bithumbRow('ETH').locator('.audit-listing-date a').getAttribute('href'), 'https://feed.bithumb.com/notice/123');
    assert.match(await bithumbRow('USDT').locator('.audit-listing-date').textContent(), /미확인/);
    assert.match(await bithumbRow('BTC').locator('.audit-quantity strong').innerText(), /49,491/);
    await page.waitForFunction(() => document.querySelector('[data-bithumb-audit-symbol="BTC"] .audit-quantity strong')?.textContent.includes('50,000'));
    assert.match(await bithumbRow('ETH').locator('.audit-quantity strong').innerText(), /^0$/);
    assert.match(await bithumbRow('USDT').locator('.audit-quantity strong').innerText(), /미확인/);
    assert.match(await bithumbRow('ETH').locator('.audit-networks').innerText(), /Ethereum.*출금 중지/s);
    assert.match(await bithumbRow('USDT').locator('.audit-networks').innerText(), /Tron.*Ethereum.*Kaia.*Aptos/s);
    assert.match(await bithumbRow('BTC').locator('.audit-quantity').getAttribute('title'), /원본 기준/);
    assert.match(await bithumbRow('BTC').locator('[data-audit-cap]').innerText(), /1,?350조원.*\$1T/s);
    assert.match(await bithumbRow('USDT').locator('[data-audit-cap]').innerText(), /미확인/, 'global supply without a sourced cap is not silently used as market cap');
    await page.locator('[data-bithumb-audit-sort="cap"]').click();
    assert.equal(await page.locator('[data-bithumb-audit-symbol]').first().getAttribute('data-bithumb-audit-symbol'), 'BTC');
    await page.locator('[data-bithumb-audit-sort="cap"]').click();
    assert.equal(await page.locator('[data-bithumb-audit-symbol]').first().getAttribute('data-bithumb-audit-symbol'), 'ETH');
    assert.equal(await page.locator('[data-bithumb-audit-symbol]').last().getAttribute('data-bithumb-audit-symbol'), 'USDT');
    await page.evaluate(() => { data.boards.bithumb.find(row => row.symbol === 'BTC').marketCapKrw = 1000000000; refreshAuditPriceCells(); });
    assert.equal(await bithumbRow('BTC').locator('[data-audit-cap] strong').innerText(), '10억원');
    await page.evaluate(() => { data.boards.bithumb.find(row => row.symbol === 'BTC').marketCapKrw = 1350000000000000; refreshAuditPriceCells(); });
    const firstRequests = bithumbRequests.length;
    await page.evaluate(() => { renderAuditPanel(); renderAuditPanel(); });
    assert.equal(bithumbRequests.length, firstRequests, 'rendering does not fan out duplicate live requests');
    assert.equal(await bithumbRow('BTC').locator('[data-audit-risk]').count(), 0, 'Upbit warnings cannot leak into Bithumb');
    assert.match(await bithumbRow('ETH').locator('[data-audit-risk]').innerText(), /상폐예정/);
    const bithumbRisk = page.locator('[data-audit-risk-only="bithumb"]');
    await bithumbRisk.check();
    assert.deepEqual(await page.locator('[data-bithumb-audit-symbol]').evaluateAll(rows => rows.map(row => row.dataset.bithumbAuditSymbol)), ['ETH']);
    assert.match(await bithumbRow('ETH').locator('.audit-quantity strong').innerText(), /^0$/, 'risk filtering preserves real zero holdings');
    await page.locator('#bithumbAuditSearchForm input').fill('BTC');
    assert.match(await page.locator('.audit-empty').innerText(), /조건에 맞는 자산이 없습니다/);
    await page.locator('#bithumbAuditSearchForm input').fill('');
    await bithumbRisk.uncheck();
    await bithumbRow('BTC').locator('[data-audit-coin-info]').click();
    assert.equal(await page.locator('#coinInfoModal').isVisible(), true);
    await page.locator('#coinNewsTab').click();
    await page.waitForFunction(() => document.querySelector('#coinIssuesPanel').textContent.includes('비트코인 뉴스 테스트'));
    await page.locator('#coinIssuesTab').click();
    await page.waitForFunction(() => document.querySelector('#coinIssuesPanel').textContent.includes('비트코인 이슈 테스트'));
    await page.locator('#coinInfoCloseBtn').click();
    await page.locator('#bithumbAuditSearchForm input').fill('테더');
    assert.equal(await page.locator('[data-bithumb-audit-symbol]').count(), 1);
    await page.locator('#bithumbAuditSearchForm input').fill('');
    await page.locator('[data-bithumb-audit-sort="quantity"]').click();
    await page.locator('[data-bithumb-audit-sort="quantity"]').click();
    assert.equal(await page.locator('[data-bithumb-audit-symbol]').first().getAttribute('data-bithumb-audit-symbol'), 'ETH');
    await page.locator('[data-bithumb-audit-sort="value"]').click();
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await bithumbRow('BTC').evaluate(node => [...node.querySelectorAll('td, strong, small')].every(item => item.scrollWidth <= item.clientWidth + 2)));
      if (process.env.AUDIT_SCREENSHOT_PREFIX) await page.screenshot({ path: `${process.env.AUDIT_SCREENSHOT_PREFIX}-bithumb-${width}.png`, fullPage: true });
    }
    bithumbFailure = true;
    await page.evaluate(() => { bithumbAuditState.at = 0; requestBithumbAuditData(); });
    await page.waitForFunction(() => !bithumbAuditState.pending);
    assert.match(await bithumbRow('BTC').locator('.audit-quantity strong').innerText(), /50,000/);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('[data-bithumb-audit-sort="cap"]').click();
    await page.locator('[data-bithumb-audit-sort="cap"]').click();
    await bithumbRisk.check();
    await page.reload(); await page.waitForSelector('[data-bithumb-audit-symbol="ETH"]');
    assert.equal(await page.locator('[data-audit-exchange="bithumb"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await bithumbRisk.isChecked(), true);
    assert.equal(await page.evaluate(() => bithumbAuditState.sort), 'cap-asc');
    await bithumbRisk.uncheck();
    await page.locator('[data-audit-exchange="upbit"]').click();
    assert.equal(await page.locator('#auditReportSelect').count(), 1);
    await page.locator('[data-audit-sort="cap"]').click();
    await page.locator('[data-audit-filter="listed"]').click();
    await chooseMarket('all');
    await page.locator('#auditSearchForm input').fill('');
    const upbitRisk = page.locator('[data-audit-risk-only="upbit"]');
    assert.equal(await upbitRisk.isChecked(), false, 'exchange filters stay independent');
    assert.match(await page.locator('[data-audit-symbol="BTC"] [data-audit-risk="upbit"]').innerText(), /유의/);
    assert.equal(await page.locator('[data-audit-symbol="ETH"] [data-audit-risk]').count(), 0, 'Bithumb delistings cannot leak into Upbit');
    await page.evaluate(() => { upbitAuditPage = 2; });
    await upbitRisk.check();
    assert.equal(await page.evaluate(() => upbitAuditPage), 1);
    assert.deepEqual((await shownSymbols()).sort(), ['BTC', 'SHELL']);
    await chooseMarket('BTC');
    assert.deepEqual(await shownSymbols(), ['SHELL'], 'BTC-only warnings are not lost');
    await page.locator('#auditSearchForm input').fill('마이쉘');
    assert.deepEqual(await shownSymbols(), ['SHELL']);
    await page.locator('#auditSearchForm input').fill('');
    await page.reload(); await page.waitForSelector('[data-audit-symbol="SHELL"]');
    assert.equal(await upbitRisk.isChecked(), true);
    await upbitRisk.focus(); await page.keyboard.press('Space');
    assert.equal(await upbitRisk.isChecked(), false);
    assert.equal((await shownSymbols()).length, 2);
    await chooseMarket('all');
    await upbitRisk.check();
    await page.evaluate(() => { data.boards.upbit.find(row => row.symbol === 'BTC').riskFlags = []; renderAuditPanel(); });
    assert.deepEqual(await shownSymbols(), ['SHELL'], 'released warnings disappear after data refresh');
    await page.evaluate(() => {
      data.scheduledDelistings = { upbit: { ETH: { expires: '2099-12-31', detail: '종료 예정', url: 'https://upbit.com/service_center/notice' } } };
      renderAuditPanel();
    });
    assert.deepEqual((await shownSymbols()).sort(), ['ETH', 'SHELL']);
    await page.evaluate(() => { data.scheduledDelistings.upbit.ETH.expires = '2000-01-01'; renderAuditPanel(); });
    assert.deepEqual(await shownSymbols(), ['SHELL'], 'expired scheduled notices are excluded');
    await page.locator('[data-audit-filter="report"]').click();
    assert.equal(await page.locator('[data-audit-symbol="FORMER"]').count(), 0, 'old delisted catalog flags are not current warnings');
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await assertAuditFits();
      if (process.env.AUDIT_SCREENSHOT_PREFIX) await page.screenshot({ path: `${process.env.AUDIT_SCREENSHOT_PREFIX}-risk-upbit-${width}.png`, fullPage: true });
    }
    assert.deepEqual(errors, []);
    await testManualCorrections();
    assert.deepEqual(errors, []);
    console.log('PASS: manual A/B corrections, precise deltas, derived values, reset, reload, save failures and conflicts; existing sourced market caps, identity guards, filters and responsive audit checks retained');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
