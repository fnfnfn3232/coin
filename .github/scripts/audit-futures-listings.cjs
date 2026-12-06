const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const identity = require('../../comparison-identity.js');
const aliases = identity.listingNameAliases();
const key = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const same = (symbol, a, b) => key(a) === key(b) || (aliases[symbol]?.includes(key(a)) && aliases[symbol].includes(key(b)));

function audit(payload) {
  const catalogIssues = ['binance', 'bybit', 'okx', 'coinbase', 'bitget', 'gateio'].filter(exchange => {
    const entry = payload.futuresListings?.[exchange], now = Date.now() / 1000;
    return !entry || entry.version !== 2 || entry.quoteAsset !== (exchange === 'coinbase' ? 'USDC' : 'USDT')
      || entry.error || !entry.observedAt || entry.observedAt > now + 60 || now - entry.observedAt > 1800
      || !Object.keys(entry.assets || {}).length || !Object.keys(entry.links || {}).length;
  });
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  const section = (start, end) => {
    const from = html.indexOf(start), to = html.indexOf(end, from + start.length);
    if (from < 0 || to < 0) throw new Error('missing_audited_renderer');
    return html.slice(from, to);
  };
  const context = vm.createContext({ data: payload, URL, Date, window: { BlockscopeComparisonIdentity: identity },
    EXTRA_SPOT_BOARDS: ['bybit', 'bitget', 'gateio', 'kucoin'], GENSYN_SYMBOL: 'AI', GENSYN_BINANCE_SYMBOL: 'AIGENSYN',
    escapeAttr: value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;') });
  vm.runInContext(section('function getComparableSymbol(', 'function getDisplaySymbol(')
    + section('function spotNamesMatch(', 'function requestPublicSpotBoard(')
    + section('const SPOT_FUTURES_EXCHANGES =', 'function getAssetRiskFlags('), context);
  const render = vm.runInContext('renderSpotFuturesListings', context);
  const groups = new Map();
  for (const [board, rows] of Object.entries(payload.boards || {})) for (const row of rows) {
    if (row.assetIdentityConflict || !row.englishName) continue;
    const symbol = String(row.symbol).toUpperCase();
    if (!groups.has(symbol)) groups.set(symbol, []);
    groups.get(symbol).push({ ...row, exchange: board });
  }
  const missing = [], identityReview = [], samples = {}, counts = {};
  let rowsChecked = 0, combinationsChecked = 0;
  for (const [board, rows] of Object.entries(payload.boards || {})) for (const row of rows) {
    if (row.assetIdentityConflict || !row.englishName) continue;
    rowsChecked++;
    const symbol = String(row.symbol).toUpperCase(), refs = groups.get(symbol) || [];
    const unambiguous = refs.every(a => refs.every(b => same(symbol, a.englishName, b.englishName)));
    const ownIds = new Set(refs.filter(ref => ref.marketIdentityVerified === true && ref.coingeckoId).map(ref => ref.coingeckoId));
    const markup = render({ ...row, exchange: board });
    const shown = [...markup.matchAll(/data-futures-listing="([a-z]+)"/g)].map(match => match[1]);
    for (const [exchange, entry] of Object.entries(payload.futuresListings || {})) {
      combinationsChecked++;
      if (!counts[exchange]) counts[exchange] = { expected: 0, shown: 0 };
      if (shown.includes(exchange)) counts[exchange].shown++;
      const raw = (entry.bases || []).find(base => base === symbol || ['1000000', '10000', '1000'].some(prefix => base === prefix + symbol)
        || (symbol === 'NEIRO' && base === '1000NEIROCTO'));
      if (!raw || entry.error || !entry.observedAt) continue;
      if (entry.unresolved?.[raw]) {
        identityReview.push({ board, symbol, exchange, sourceNames: entry.unresolved[raw] });
        continue;
      }
      if (!unambiguous || ownIds.size > 1) {
        if (!shown.includes(exchange)) identityReview.push({ board, symbol, exchange });
        continue;
      }
      counts[exchange].expected++;
      if (!shown.includes(exchange)) missing.push({ board, symbol, name: row.englishName, exchange,
        names: entry.assets?.[symbol] || null, link: entry.links?.[symbol] || null,
        rowId: row.coingeckoId || null, listingIds: entry.assetIds?.[symbol] || null });
    }
    if (['SUI', 'AAVE', 'CRO', 'MNT', 'XAUT'].includes(symbol)) samples[`${board}:${symbol}`] = shown;
  }
  return { rowsChecked, combinationsChecked, counts, catalogIssues, missing, identityReview, samples };
}

module.exports = audit;
if (require.main === module) {
  const report = audit(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
  console.log('Futures rendered coverage audit:', JSON.stringify({ ...report,
    missingCount: report.missing.length, missing: report.missing.slice(0, 30),
    identityReview: [...new Set(report.identityReview.map(row => row.symbol))] }));
  if (report.missing.length || report.catalogIssues.length) process.exitCode = 1;
}
