const identity = require('../../comparison-identity.js');

function assessComparisonHealth(audit, now = Date.now()) {
  if (audit?.monitorVersion !== 1 || !audit.local?.length || !Array.isArray(audit.references)) throw new Error('invalid_comparison_audit');
  const fresh = at => Number.isFinite(at) && at <= now + 5000 && now - at <= 120000;
  const additional = new Set(['gateio', 'bybit', 'bitget', 'okx']);
  const sources = audit.references.map(source => ({ ...source, prices: new Set(source.pricedSymbols || []), index: new Map() }));
  const listingIdentityReview = [], reviewSources = new Set(['binance', 'coinbase', 'robinhood', 'bybit', 'bitget', 'gateio']);
  const nameKey = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const safeName = name => String(name || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 120);
  for (const source of sources) for (const row of source.rows || []) {
    const symbol = identity.symbol(row, source.board);
    if (!source.index.has(symbol)) source.index.set(symbol, []);
    source.index.get(symbol).push(row);
  }
  const rows = audit.local.map(item => {
    const key = identity.symbol(item.row, item.board);
    const listed = sources.flatMap(source => (source.index.get(key) || []).map(row => ({ source, row })));
    const matches = listed.filter(({ source, row }) => (!additional.has(source.board)
      || (Number.isFinite(source.catalogAt) && source.catalogAt > 0 && source.catalogAt <= now + 5000 && now - source.catalogAt <= 86400000))
      && identity.matches(item.row, row, { baseBoard: item.board, referenceBoard: source.board, info: item.info }));
    // Review each exchange independently; a healthy Coinbase match must not hide a missing Gate label.
    for (const candidate of listed) {
      if (!reviewSources.has(candidate.source.board)
        || identity.matches(item.row, candidate.row, { baseBoard: item.board, referenceBoard: candidate.source.board, info: item.info })) continue;
      const own = nameKey(item.row.englishName), foreign = nameKey(candidate.row.englishName);
      if (!own || !foreign || own === foreign) continue;
      const withoutToken = name => name.replace(/tokens?$/, '');
      const variant = own !== foreign && withoutToken(own).length >= 5 && withoutToken(own) === withoutToken(foreign);
      listingIdentityReview.push([item.board, item.row.symbol, candidate.source.board,
        safeName(item.row.englishName), safeName(candidate.row.englishName), variant ? 'name_variant' : 'unmatched_name']);
    }
    // The browser rejects ambiguous matches within one exchange too.
    const unique = matches.filter(item => matches.filter(other => other.source.board === item.source.board).length === 1);
    const counterpart = audit.local.filter(other => other.board !== item.board
      && identity.matches(item.row, other.row, { baseBoard: item.board, referenceBoard: other.board, info: item.info, referenceInfo: other.info }));
    let state, board = '';
    if (unique.length) {
      const reference = unique.find(({ source, row }) => fresh(source.observedAt) && source.prices.has(row.symbol)) || unique[0];
      board = reference.source.board;
      const needsPeg = board !== 'coinbase';
      const peg = sources.find(source => source.board === 'coinbase');
      state = !item.priceAvailable || !fresh(item.observedAt) || !fresh(reference.source.observedAt) || !reference.source.prices.has(reference.row.symbol)
        || (needsPeg && (!peg?.prices.has('USDT') || !fresh(peg.observedAt))) ? 'delayed' : audit.fxUsable ? 'ok' : 'fx';
    } else if (counterpart.length === 1) {
      board = counterpart[0].board;
      state = item.priceAvailable && fresh(item.observedAt) && counterpart[0].priceAvailable && fresh(counterpart[0].observedAt) ? 'domestic' : 'delayed';
    } else state = listed.length ? 'identity' : 'no_market';
    return [item.board, item.row.symbol, state, board];
  });
  listingIdentityReview.sort((a, b) => Number(b[5] === 'name_variant') - Number(a[5] === 'name_variant'));
  const boundedReview = []; let reviewBytes = 2;
  for (const entry of listingIdentityReview) {
    const bytes = Buffer.byteLength(JSON.stringify(entry), 'utf8') + (boundedReview.length ? 1 : 0);
    if (boundedReview.length === 200 || reviewBytes + bytes > 12000) break;
    boundedReview.push(entry); reviewBytes += bytes;
  }
  return { rows, listingIdentityReview: boundedReview };
}

module.exports = { assessComparisonHealth };
