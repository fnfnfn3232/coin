const assert = require('node:assert/strict');
const audit = require('./.github/scripts/audit-futures-listings.cjs');
const entry = { version: 2, quoteAsset: 'USDT', observedAt: Date.now() / 1000,
  bases: ['SUI'], assets: { SUI: ['Sui'] }, links: { SUI: 'https://www.binance.com/en/futures/SUIUSDT' } };
const payload = { boards: { upbit: [{ symbol: 'SUI', englishName: 'Sui' }] }, futuresListings: { binance: entry } };
assert.equal(audit(payload).missing.length, 0);
assert.equal(audit(payload).counts.binance.shown, 1);
assert.equal(audit({ ...payload, futuresListings: { binance: { ...entry, assets: {} } } }).missing.length, 1);
assert.equal(audit({ ...payload, futuresListings: { binance: { ...entry, links: { SUI: 'https://evil.example/SUIUSDT' } } } }).missing.length, 1);
const aliased = { ...payload, boards: { coinbase: [{ symbol: 'SUI', compareSymbol: 'NATIVEALIAS', englishName: 'Sui' }] } };
assert.equal(audit(aliased).counts.binance.shown, 1, 'native listing remains valid when comparison ticker differs');
const conflict = { ...payload, boards: { upbit: [{ symbol: 'SUI', englishName: 'Sui', marketIdentityVerified: true, coingeckoId: 'sui' }] },
  futuresListings: { binance: { ...entry, assetIds: { SUI: ['unrelated-project'] } } } };
assert.equal(audit(conflict).counts.binance.shown, 0, 'verified identity conflicts remain blocked');
assert.equal(audit(conflict).missing.length, 1, 'coverage audit detects identity conflicts requiring review');
const ambiguous = { boards: { upbit: [{ symbol: 'AI', englishName: 'Gensyn' }], bybit: [{ symbol: 'AI', englishName: 'Sleepless AI' }] },
  futuresListings: { bybit: { ...entry, bases: ['AI'], assets: { AI: ['Sleepless AI'] }, links: { AI: 'https://www.bybit.com/trade/usdt/AIUSDT' } } } };
assert.equal(audit(ambiguous).counts.bybit.shown, 1);
assert.equal(audit(ambiguous).missing.length, 0);
assert.equal(audit(ambiguous).identityReview.length, 1);
console.log('Futures full-render coverage regression checks passed');
const multiplier = { boards: { bitget: [{ symbol: 'CHEEMS', englishName: 'Cheems (cheems.pet)' },
  { symbol: 'NEIROCTO', englishName: 'Neiro' }] }, futuresListings: {
  binance: { ...entry, bases: ['1000CHEEMS'], assets: { '1000CHEEMS': ['Cheems (cheems.pet)'] },
    links: { '1000CHEEMS': 'https://www.binance.com/en/futures/1000CHEEMSUSDT' } },
  bybit: { ...entry, bases: ['1000NEIROCTO'], assets: { NEIRO: ['Neiro'] }, links: { NEIRO: 'https://www.bybit.com/trade/usdt/1000NEIROCTOUSDT' } } } };
assert.equal(audit(multiplier).missing.length, 0);
assert.equal(audit(multiplier).counts.binance.shown, 1);
assert.equal(audit(multiplier).counts.bybit.shown, 1);
const cats = { boards: { bybit: [{ symbol: "CAT", englishName: "Simon's Cat" }], bitget: [{ symbol: "CAT", englishName: "Simons Cat" }] },
  futuresListings: { binance: { ...entry, bases: ["1000CAT"], assets: { "1000CAT": ["1000Simon's Cat"] },
    links: { "1000CAT": "https://www.binance.com/en/futures/1000CATUSDT" } } } };
assert.equal(audit(cats).missing.length, 0);
assert.equal(audit(cats).counts.binance.shown, 2);
const unrelatedCat = { ...cats, boards: { bybit: [{ symbol: "CAT", englishName: "Other Cat" }] } };
assert.equal(audit(unrelatedCat).counts.binance.shown, 0);
const expired = { ...payload, futuresListings: { binance: { ...entry, observedAt: Date.now() / 1000 - 12 * 3600 } } };
assert.equal(audit(expired).counts.binance.shown, 1, 'last verified logos remain visible during a stopped collector');
assert.equal(audit(expired).missing.length, 0);
assert.ok(audit(expired).catalogIssues.includes('binance'));
assert.ok(audit({ boards: payload.boards }).catalogIssues.includes('binance'), 'a completely missing catalog must not pass as zero omissions');
