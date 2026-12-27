(function (root) {
  'use strict';
  const quantity = value => {
    const text = String(value ?? '').trim();
    return /^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/.test(text) ? BigInt(text.replaceAll(',', '')) : null;
  };
  function decimal(value) {
    if (typeof value !== 'string' || value.length > 80) return null;
    const text = value.trim();
    if (!/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d{1,18})?$/.test(text)) return null;
    const [whole, fraction = ''] = text.replaceAll(',', '').split('.');
    if (whole.length > 30) return null;
    const tail = fraction.replace(/0+$/, '');
    return whole + (tail ? '.' + tail : '');
  }
  function parts(value) {
    const text = decimal(String(value ?? ''));
    if (text === null) return null;
    const [whole, fraction = ''] = text.split('.');
    return { value: BigInt(whole + fraction), scale: fraction.length, text };
  }
  function aligned(a, b) {
    const scale = Math.max(a.scale, b.scale);
    return [a.value * 10n ** BigInt(scale - a.scale), b.value * 10n ** BigInt(scale - b.scale), scale];
  }
  function scaledText(value, scale) {
    const sign = value < 0n ? '-' : '', absolute = value < 0n ? -value : value;
    if (!scale) return sign + String(absolute);
    const text = String(absolute).padStart(scale + 1, '0');
    const tail = text.slice(-scale).replace(/0+$/, '');
    return sign + text.slice(0, -scale) + (tail ? '.' + tail : '');
  }
  function formatQuantity(value) {
    const negative = String(value).startsWith('-'), text = decimal(String(value).replace(/^-/, ''));
    if (text === null) return '-';
    const [whole, fraction] = text.split('.');
    return (negative ? '-' : '') + BigInt(whole).toLocaleString('ko-KR') + (fraction ? '.' + fraction : '');
  }
  function ratio(ledger, blockchain) {
    const a = parts(ledger), b = parts(blockchain);
    if (!a || !b || a.value === 0n) return null;
    const [denominator, numerator] = aligned(a, b);
    const hundredths = (numerator * 10000n + denominator / 2n) / denominator;
    return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}%`;
  }
  function applyAdjustment(values, adjustment) {
    const result = [...values];
    const ledger = decimal(adjustment?.ledgerQuantity), blockchain = decimal(adjustment?.blockchainQuantity);
    const ledgerAdjusted = ledger !== null, blockchainAdjusted = blockchain !== null;
    if (ledgerAdjusted) result[2] = formatQuantity(ledger);
    if (blockchainAdjusted) result[3] = formatQuantity(blockchain);
    if (ledgerAdjusted || blockchainAdjusted) result[4] = ratio(result[2], result[3]) || '-';
    return { values: result, adjusted: ledgerAdjusted || blockchainAdjusted, ledgerAdjusted, blockchainAdjusted };
  }
  function index(rows) {
    const result = new Map();
    for (const row of rows || []) {
      const symbol = String(row?.[1] || '').trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9._-]*$/.test(symbol)) continue;
      result.set(symbol, result.has(symbol) ? null : row);
    }
    return result;
  }
  function compare(current, previous, field = 3, enabled = true) {
    if (!enabled) return { state: 'no_comparison', delta: null, percent: null };
    if (!current) return { state: 'not_reported', delta: null, percent: null };
    if (!previous) return { state: 'new', delta: null, percent: null };
    if (String(current[1]).toUpperCase() !== String(previous[1]).toUpperCase()) return { state: 'invalid', delta: null, percent: null };
    const beforePart = parts(previous[field]), afterPart = parts(current[field]);
    if (!beforePart || !afterPart) return { state: 'invalid', delta: null, percent: null };
    const [before, after, scale] = aligned(beforePart, afterPart), delta = after - before;
    let percent = before > 0n && delta === 0n ? '0.00%' : null;
    if (before > 0n && delta !== 0n) {
      const absolute = delta < 0n ? -delta : delta;
      const hundredths = (absolute * 10000n + before / 2n) / before;
      percent = hundredths ? `${delta > 0n ? '+' : '-'}${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}%`
        : `${delta > 0n ? '증가' : '감소'} 0.01% 미만`;
    }
    return { state: delta > 0n ? 'increase' : delta < 0n ? 'decrease' : 'unchanged',
      delta: scaledText(delta, scale), previous: beforePart.text, current: afterPart.text, percent };
  }
  function formatDelta(change) {
    if (change.delta === null) return { new: '신규 수록', not_reported: '이번 보고서 미수록', invalid: '비교 불가', no_comparison: '-' }[change.state] || '-';
    return `${!String(change.delta).startsWith('-') && change.delta !== '0' ? '+' : ''}${formatQuantity(change.delta)}개`;
  }
  function compareDelta(a, b) {
    if (a?.delta === null || a?.delta === undefined) return b?.delta === null || b?.delta === undefined ? 0 : 1;
    if (b?.delta === null || b?.delta === undefined) return -1;
    const negativeX = String(a.delta).startsWith('-'), negativeY = String(b.delta).startsWith('-');
    const [absoluteX, absoluteY] = aligned(parts(String(a.delta).replace(/^-/, '')), parts(String(b.delta).replace(/^-/, '')));
    const x = negativeX ? -absoluteX : absoluteX, y = negativeY ? -absoluteY : absoluteY;
    return x === y ? 0 : x < y ? -1 : 1;
  }
  function periodLabel(report, includeDate = false) {
    const at = Date.parse(report?.referenceAt);
    if (!Number.isFinite(at)) return report?.publishedLabel || report?.reportId || '보고서';
    const date = new Date(at + 9 * 3600000 - 1);
    const month = date.getUTCMonth() + 1;
    return `${date.getUTCFullYear()}년 ${Math.ceil(month / 3)}분기${includeDate ? ` · ${month}.${date.getUTCDate()} 기준` : ''}`;
  }
  const api = { quantity, decimal, formatQuantity, ratio, applyAdjustment, index, compare, formatDelta, compareDelta, periodLabel };
  root.UpbitAuditReport = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window === 'undefined' ? globalThis : window);
