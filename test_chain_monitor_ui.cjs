const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const root = __dirname, html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const snapshot = require('./test_market_fixture.cjs')();
  const now = Date.now(), errors = [], calls = [];
  let payload = { version: 2, checkedAt: now, stale: false, coverage: { responding: 2, total: 3, configured: 2 }, rows: [
    { id: 'upbit:CFX:espace', chain: 'conflux-espace', exchange: 'upbit', symbol: 'CFX', name: '콘플럭스', network: 'Conflux eSpace', scope: 'supported',
      blockState: 'halt_suspected', directConfigured: true, blockAt: now - 19 * 3600000, height: 16223547, source: 'rpc', samples: 2, sourceCheckedAt: now, wallet: 'paused', walletAt: now },
    { id: 'bithumb:CFX:core', exchange: 'bithumb', symbol: 'CFX', name: '콘플럭스', network: 'Conflux Core Space', scope: 'related',
      blockState: 'normal', directConfigured: true, blockAt: null, progressAt: now - 1000, height: 16223548, source: 'rpc', samples: 2, sourceCheckedAt: now, wallet: 'unknown' },
    { id: 'upbit:ETH', chain: 'ethereum', exchange: 'upbit', symbol: 'ETH', name: '이더리움', network: 'Ethereum', scope: 'supported',
      blockState: 'normal', directConfigured: false, monitorReason: '공개 메인넷 조회기 추가 검증 필요', blockAt: now - 1000, height: 26000000, source: 'upbit', samples: 1, sourceCheckedAt: now, wallet: 'working', walletAt: now },
    { id: 'bithumb:NEW', chain: 'unknown:new', exchange: 'bithumb', symbol: 'NEW', name: '<img src=x onerror=alert(1)>', network: 'Unknown', scope: 'supported',
      blockState: 'unknown', directConfigured: false, monitorReason: '공개 단일 블록 높이가 없는 네트워크', blockAt: null, sourceCheckedAt: 0, wallet: 'unknown' },
  ], events: [{ id: 'e1', kind: 'block', state: 'halt_suspected', at: now - 1000, network: 'Conflux eSpace', targets: [{ exchange: 'upbit', symbol: 'CFX' }], recovered: false }] };
  const asset = (symbol, name) => ({ id: `bithumb:${symbol}:asset`, exchange: 'bithumb', symbol, name, scope: 'asset', network: '전체 입출금',
    blockState: 'unknown', wallet: 'working', walletAt: now });
  const network = (symbol, name, chain, label) => ({ id: `bithumb:${symbol}:${chain}`, exchange: 'bithumb', symbol, name, chain, network: label,
    scope: 'supported', directConfigured: true, blockState: 'normal', source: 'rpc', samples: 2, sourceCheckedAt: now, blockAt: now - 1000,
    wallet: 'unknown', walletAt: now - 3600000 });
  payload.rows.push(asset('CFX', '콘플럭스'), { ...network('CFX', '콘플럭스', 'conflux-espace', 'Conflux eSpace'), blockAt: null, progressAt: now - 1000 },
    asset('BTC', '비트코인'), network('BTC', '비트코인', 'bitcoin', 'Bitcoin'),
    { ...network('BTC', '비트코인', 'bitcoin', 'BTC'), sourceCheckedAt: now - 1000, blockState: 'source_error' },
    asset('USDT', '테더'), network('USDT', '테더', 'ethereum', 'Ethereum'), network('USDT', '테더', 'tron', 'Tron'));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || process.env.CHROME_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => { window.WebSocket = class { static OPEN = 1; constructor() { this.readyState = 0; } close() { this.readyState = 3; } send() {} }; });
    await context.route('https://**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'fnfnfn3232.github.io') {
        if (url.pathname === '/coin/') return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
        if (url.pathname.endsWith('/data.js')) return route.fulfill({ body: `window.BOARD_DATA=${JSON.stringify(snapshot)};`, contentType: 'text/javascript' });
        const file = path.resolve(root, '.' + url.pathname.replace(/^\/coin/, ''));
        return route.fulfill({ body: file.startsWith(root + path.sep) && fs.existsSync(file) ? fs.readFileSync(file) : '', contentType: file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      }
      let result = {};
      if (url.pathname === '/api/session') result = { authenticated: true, role: 'member', subject: 'monitor-test', boardReadApproved: true, expiresAt: now + 86400000, token: 'test-session' };
      if (url.pathname === '/api/market-data') result = snapshot;
      if (url.pathname === '/api/chain-monitor') { calls.push(url.pathname); result = payload; }
      if (url.pathname === '/api/news') result = { items: [], total: 0, hasMore: false };
      return route.fulfill({ json: result });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://fnfnfn3232.github.io/coin/');
    await page.waitForFunction(() => siteAuthConfirmed && chainMonitorState.data?.version === 2);
    await page.locator('#resourcesMenuBtn').click();
    await page.locator('[data-resource-view="chainmonitor"]').click();
    await page.waitForSelector('.chain-monitor-table');
    assert.equal(await page.locator('[data-monitor-exchange]').count(), 2);
    assert.equal(await page.locator('#chainMonitorExchange').count(), 0, 'exchange dropdown is replaced by two direct tabs');
    assert.equal(await page.locator('[data-monitor-exchange="upbit"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-monitor-row]').count(), 1);
    assert.equal(await page.evaluate(() => chainMonitorState.mode), 'blocks', 'the first screen shows block incidents, not healthy chains');
    assert.match(await page.locator('.chain-monitor-table').innerText(), /블록 진행 중단 의심/);
    assert.match(await page.locator('.chain-monitor-table').innerText(), /입출금 중단/);
    assert.match(await page.locator('.chain-monitor-title').innerText(), /체인 직접 응답 1\/2/);
    await page.evaluate(() => {
      const row = chainMonitorState.data.rows[0];
      chainMonitorState.data = { ...chainMonitorState.data, rows: [
        ['HEALTHY', 'normal', 0], ['WALLET', 'normal', 0], ['NODE', 'node_delayed', 30], ['EARLY', 'early_warning', 60],
        ['HALTOLD', 'halt_suspected', 10], ['RPC', 'rpc_delayed', 40], ['HALTNEW', 'halt_suspected', 50],
        ['BACKUP', 'backup_monitor', 0], ['PRIOR', 'backup_monitor', 20],
      ].map(([symbol, blockState, stateSince]) => ({ ...row, id: symbol, symbol, chain: symbol, blockState, stateSince,
        wallet: symbol === 'WALLET' ? 'paused' : 'working', source: ['BACKUP', 'PRIOR'].includes(symbol) ? 'upbit_backup' : 'rpc',
        lastKnownBlockState: symbol === 'PRIOR' ? 'halt_suspected' : 'unknown' })) };
      renderChainMonitorPanel();
    });
    assert.deepEqual(await page.locator('[data-monitor-row]').evaluateAll(rows => rows.map(row => row.dataset.monitorRow)),
      ['upbit:HALTNEW', 'upbit:PRIOR', 'upbit:HALTOLD', 'upbit:EARLY', 'upbit:RPC', 'upbit:NODE']);
    assert.match(await page.locator('[data-monitor-row="upbit:EARLY"]').innerText(), /조기 경보/);
    assert.match(await page.locator('[data-monitor-row="upbit:PRIOR"]').innerText(), /마지막 확인: 블록 진행 중단 의심/);
    await page.locator('[data-monitor-mode="all"]').click();
    await page.locator('[data-monitor-row="upbit:BACKUP"] .monitor-chain-details summary').click();
    assert.match(await page.locator('[data-monitor-row="upbit:BACKUP"]').innerText(), /직접 조회 제한 · 업비트 노드 보조 감시/);
    await page.evaluate(rows => { chainMonitorState.data.rows = rows; chainMonitorState.mode = 'blocks'; renderChainMonitorPanel(); }, payload.rows);
    await page.locator('[data-monitor-mode="unconnected"]').click();
    assert.equal(await page.locator('[data-monitor-row]').count(), 1);
    await page.locator('.monitor-chain-details').evaluateAll(details => details.forEach(detail => { detail.open = true; }));
    assert.match(await page.locator('.chain-monitor-table').innerText(), /거래소 노드만 확인/);
    const tabCalls = calls.length;
    await page.locator('[data-monitor-exchange="bithumb"]').focus();
    await page.locator('[data-monitor-exchange="bithumb"]').press('Enter');
    assert.equal(calls.length, tabCalls, 'tab changes use the shared sample without new RPC requests');
    assert.equal(await page.locator('[data-monitor-exchange="bithumb"]').getAttribute('aria-pressed'), 'true');
    await page.locator('.monitor-chain-details').evaluateAll(details => details.forEach(detail => { detail.open = true; }));
    assert.match(await page.locator('.chain-monitor-table').innerText(), /공개 단일 블록 높이가 없는 네트워크/);
    await page.locator('[data-monitor-mode="all"]').click();
    assert.equal(await page.evaluate(() => groupMonitorCoins(chainMonitorState.data.rows).length), 6);
    assert.equal(await page.locator('[data-monitor-row]').count(), 4);
    assert.match(await page.locator('[data-monitor-mode="all"]').innerText(), /전체 4개 코인/);
    assert.doesNotMatch(await page.locator('.chain-monitor-table').innerText(), /참고 네트워크|Conflux Core Space/);
    assert.equal(await page.locator('.chain-monitor-table img').count(), 0, 'untrusted source names remain text');
    await page.locator('[data-monitor-exchange="bithumb"]').click();
    assert.equal(await page.locator('[data-monitor-row]').count(), 4);
    assert.match(await page.locator('[data-monitor-mode="all"]').innerText(), /전체 4개 코인/);
    assert.equal(await page.locator('[data-monitor-row="bithumb:BTC"]').count(), 1, 'asset status and duplicate chain aliases cannot create extra coin rows');
    assert.equal(await page.locator('[data-monitor-row="bithumb:BTC"] .monitor-chain-list li').count(), 1);
    assert.match(await page.locator('[data-monitor-row="bithumb:BTC"]').innerText(), /입출금 가능/);
    assert.equal(await page.locator('[data-monitor-row="bithumb:USDT"] .monitor-chain-list li').count(), 2, 'all supported chains remain available inside the same coin row');
    assert.equal(await page.evaluate(() => {
      const rows = chainMonitorState.data.rows.filter(row => row.symbol === 'USDT').map(row => row.scope === 'supported' ? { ...row, blockState: 'halt_suspected' } : row);
      return groupMonitorCoins(rows).filter(coin => coin.alert).length;
    }), 1, 'several abnormal chains still count as one affected coin');
    const restricted = await page.evaluate(() => {
      const rows = chainMonitorState.data.rows.filter(row => row.symbol === 'USDT').map(row => row.chain === 'tron' ? { ...row, wallet: 'deposit_only' } : row);
      const coin = groupMonitorCoins(rows)[0];
      return { alert: coin.alert, html: renderMonitorCoin(coin) };
    });
    assert.equal(restricted.alert, true);
    assert.match(restricted.html, /Tron: 출금 중단/, 'a healthy asset-wide status must not hide one restricted supported network');
    await page.screenshot({ path: path.join(process.env.MONITOR_QA_DIR || require('node:os').tmpdir(), 'chain-monitor-bithumb-coins.png') });
    await page.locator('#chainMonitorSearch input').fill('CFX');
    await page.locator('#chainMonitorSearch').evaluate(form => form.requestSubmit());
    assert.equal(await page.locator('[data-monitor-row]').count(), 1);
    await page.locator('.monitor-chain-details summary').click();
    assert.doesNotMatch(await page.locator('.chain-monitor-table').innerText(), /참고 네트워크/);
    assert.match(await page.locator('.chain-monitor-table').innerText(), /진행 관측/);
    await page.evaluate(() => renderChainMonitorPanel());
    assert.equal(await page.locator('.monitor-chain-details').evaluate(details => details.open), true, 'refresh rendering preserves expanded chain details');
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await page.locator('.chain-monitor-table').evaluate(table => table.getBoundingClientRect().width >= 960));
      assert.equal(await page.locator('.chain-monitor-table').evaluate(table => getComputedStyle(table).display), 'table');
      await page.screenshot({ path: path.join(process.env.MONITOR_QA_DIR || require('node:os').tmpdir(), `chain-monitor-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('[data-monitor-exchange="upbit"]').click();
    await page.locator('#chainMonitorSearch input').fill('');
    await page.locator('#chainMonitorSearch').evaluate(form => form.requestSubmit());
    await page.locator('[data-monitor-mode="history"]').click();
    assert.match(await page.locator('.chain-monitor-table').innerText(), /블록 진행 중단 의심/);
    payload = { ...payload, checkedAt: now + 2000, events: [{ ...payload.events[0], id: 'recovered', at: now + 1000, state: 'normal', recovered: true }, ...payload.events] };
    await page.evaluate(async () => { chainMonitorState.checkedAt = 0; await requestChainMonitor(); });
    assert.match(await page.locator('.chain-monitor-table').innerText(), /정상 복구/);
    await page.locator('#marketToggleBtn').click();
    payload = { ...payload, checkedAt: now + 4000, events: [{ ...payload.events[0], id: 'new', at: now + 3000 }, ...payload.events] };
    await page.evaluate(async () => { chainMonitorState.checkedAt = 0; await requestChainMonitor(); });
    assert.equal(await page.locator('#chainMonitorNotice').isVisible(), true);
    await page.locator('#chainMonitorNotice').click();
    assert.equal(await page.evaluate(() => state.viewMode), 'chainmonitor');
    payload = { ...payload, stale: true };
    await page.evaluate(async () => { chainMonitorState.checkedAt = 0; await requestChainMonitor(); });
    await page.locator('[data-monitor-mode="all"]').click();
    assert.doesNotMatch(await page.locator('.chain-monitor-table').innerText(), /블록 진행 정상|입출금 가능/);
    await page.locator('[data-monitor-mode="alerts"]').click();
    assert.match(await page.locator('.chain-monitor-table').innerText(), /마지막 확인: 블록 진행 중단 의심/);
    payload = { ...payload, stale: false, rows: Array.from({ length: 488 }, (_, index) => {
      const symbol = `COIN${index}`;
      return [asset(symbol, symbol), network(symbol, symbol, 'ethereum', 'Ethereum'), network(symbol, symbol, 'tron', 'Tron')];
    }).flat() };
    await page.evaluate(async () => { chainMonitorState.checkedAt = 0; await requestChainMonitor(); });
    await page.locator('[data-monitor-exchange="bithumb"]').click();
    await page.locator('[data-monitor-mode="all"]').click();
    assert.match(await page.locator('[data-monitor-mode="all"]').innerText(), /전체 488개 코인/);
    assert.equal(await page.locator('[data-monitor-row]').count(), 50);
    assert.match(await page.locator('.chain-monitor-toolbar').innerText(), /488개 코인 · 1 \/ 10/);
    const groupedCalls = calls.length;
    await page.locator('[data-monitor-page="2"]').click();
    assert.equal(calls.length, groupedCalls, 'grouping and pagination must not add network requests');
    assert.equal(await page.locator('[data-monitor-row="bithumb:COIN50"]').count(), 1);
    const before = calls.length;
    await page.evaluate(async () => { clearSiteLoginState(); await requestChainMonitor(true); });
    assert.equal(calls.length, before);
    assert.equal(await page.evaluate(() => chainMonitorState.data), null);
    assert.deepEqual(errors, []);
    console.log('PASS: two direct KRW exchange tabs, one row per coin, deduplicated chain aliases, per-exchange coin counts, 488-coin pagination, no extra tab requests, details, alerts, history, escaping, logout and desktop/mobile layouts');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
