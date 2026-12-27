import { exchangeNoticeLines, upbitDetail } from './exchange-notices.js';
import { formatChainAlertKrw } from './chain-alerts.js';
import { captureNativeAlert, ensureNativeTables, nativeWalletNoticesEnabled } from './native-alerts.js';

const KEY = 'upbit-immediate-wallet-notices-v1';
export const WALLET_VALUE_LIMIT_KRW = 3500000000;
const MAX_AGE = 10 * 60000;
const candidate = title => /(?:입출금|입금|출금)[\s\S]*(?:중단|중지)/.test(title)
  && !/재개|완료|취소|철회|예정|사전\s*안내/.test(title);
const identity = row => String(row.uuid || row.id || '').toLowerCase();
const published = row => Date.parse(row.first_listed_at || row.listed_at) || 0;
const revision = async row => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([row.title, row.listed_at, row.first_listed_at]))))]
  .map(value => value.toString(16).padStart(2, '0')).join('');

export function parseImmediateWalletNotice(row) {
  const title = String(row?.title || ''), lines = exchangeNoticeLines(row?.body), body = lines.join('\n');
  if (!candidate(title) || !body) return null;
  // Scheduled suspension stays excluded even after its announced starting time passes.
  const starts = lines.filter(line => /^(?:[-*•]\s*)?(?:(?:입출금|입금|출금)\s*)?(?:지원\s*)?(?:일시\s*)?(?:중단|중지)\s*(?:시점|시각|일시|기간|일정)\s*[:：|]/.test(line));
  const immediate = /공지(?:사항)?\s*(?:등록|게시)\s*(?:시점|시각|즉시)|즉시|현재/;
  if (/(?:중단|중지)(?:할|될)?\s*예정|(?:내일|모레|\d+\s*(?:시간|일|분)\s*(?:뒤|후))[^.\n]*(?:입출금|입금|출금)[^.\n]*(?:중단|중지)/.test(body)) return null;
  if (starts.some(line => !immediate.test(line))
    || /(?:\d{1,2}[/.월]\s*\d{1,2}|\d{1,2}:\d{2}|\d+\s*(?:시간|일|분)\s*(?:뒤|후))/.test(title)) return null;
  if (!starts.some(line => immediate.test(line))
    && !lines.some(line => /즉시[^.\n]*(?:입출금|입금|출금)[^.\n]*(?:중단|중지)|(?:입출금|입금|출금)[^.\n]*즉시[^.\n]*(?:중단|중지)|현재[^.\n]*(?:입출금|입금|출금)[^.\n]*(?:중단|중지)(?:되었|된|되어|\s*중|\s*상태)/.test(line))) return null;
  const symbols = [...new Set([...title.matchAll(/\(([A-Z0-9]{1,40})\)/g)].map(match => match[1]))];
  // Network-wide notices may list their affected assets only in the body.
  if (!symbols.length) {
    const start = lines.findIndex(line => /대상\s*(?:디지털\s*)?자산|대상\s*(?:코인|종목)|지원\s*중단\s*자산/.test(line));
    if (start >= 0) for (const line of lines.slice(start, start + 21)) {
      if (/(?:중단|중지)\s*(?:시점|기간|일시)|유의\s*사항/.test(line)) break;
      symbols.push(...[...line.matchAll(/\(([A-Z0-9]{1,40})\)/g)].map(match => match[1]));
    }
  }
  if (!symbols.length) return null;
  const scope = /입출금|입금\s*[·/및,]+\s*출금/.test(title) ? '입출금' : /출금/.test(title) ? '출금' : '입금';
  return { symbols: [...new Set(symbols)], scope, title, started: starts[0] || '공지 등록 시점 즉시 중단' };
}

export function walletNoticeMessages(notice, market, exposure, at) {
  const rows = new Map((market?.boards?.upbit || []).filter(row => row.pair === `${row.symbol}/KRW`).map(row => [row.symbol, row]));
  const details = notice.symbols.flatMap(symbol => {
    if (!rows.has(symbol)) return [];
    const info = exposure[`upbit:${symbol}`], value = info?.valueKrw;
    if (!Number.isFinite(value) || value < 0 || value > WALLET_VALUE_LIMIT_KRW) return [];
    const name = String(rows.get(symbol).name || rows.get(symbol).koreanName || symbol).replace(/[\r\n]/g, ' ').slice(0, 100);
    return [`${name}(${symbol}) · 업비트 내부시총 약 ${formatChainAlertKrw(value)}${info.quantityModified ? ' · 수정됨' : ''}\n보유수량: ${info.quantity ?? '미확인'}개\n평가가격 기준: ${new Date(info.priceAt).toISOString()}${info.priceStale ? ' · 이전 가격' : ''}`];
  });
  const header = `[업비트 즉시 ${notice.scope} 중단 공지]\n${notice.title.slice(0, 300)}\n`;
  const footer = `\n\n중단 시점: ${notice.started.slice(0, 160)}\n내부시총은 보유수량×참조가격인 평가액이며 실시간 보유수량이 아닙니다.\nhttps://www.upbit.com/service_center/notice?id=${notice.id}`;
  const bytes = text => new TextEncoder().encode(text).byteLength;
  const pages = []; let page = header;
  for (const detail of details) {
    if (bytes(page + '\n' + detail + '\n' + footer) > 3000 && page !== header) { pages.push(page + footer); page = header; }
    page += '\n' + detail + '\n';
  }
  if (details.length) pages.push(page + footer);
  return pages;
}

export async function deliverWalletNotices(storage, rows, now, startedAt, readExposure, fetcher = fetch, afterEnqueue = () => {}) {
  ensureNativeTables(storage);
  const current = await storage.get(KEY);
  const baseline = current || { startedAt, seen: {} };
  let pending = false, retryMs = 0, captured = false;
  for (const row of rows.slice(0, 20)) {
    const id = identity(row), stamp = await revision(row), at = published(row);
    if (!/^(?:\d{1,16}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(id) || baseline.seen[id]?.revision === stamp) continue;
    const finish = async () => storage.transaction(async tx => {
      const latest = await tx.get(KEY) || baseline;
      latest.seen[id] = { revision: stamp, at: now };
      latest.seen = Object.fromEntries(Object.entries(latest.seen).sort((a, b) => b[1].at - a[1].at).slice(0, 700));
      await tx.put(KEY, latest);
    });
    if (!at || at < baseline.startedAt || at > now + 60000 || now - at > MAX_AGE || !candidate(row.title || '')
      || !nativeWalletNoticesEnabled(storage)) {
      await finish(); continue;
    }
    try {
      const detail = typeof row.body === 'string' ? row : await upbitDetail(row, fetcher);
      if (published(detail) !== at || now - published(detail) > MAX_AGE) throw new Error('wallet_notice_date_invalid');
      const notice = parseImmediateWalletNotice(detail);
      if (notice) {
        notice.id = id;
        const targets = notice.symbols.map(symbol => ({ exchange: 'upbit', symbol }));
        const { market, exposure, revision: exposureRevision } = await readExposure(targets);
        const parts = walletNoticeMessages(notice, market, exposure, at);
        await storage.transaction(async tx => {
          const config = await tx.get('chain-alert-config-v1');
          if ((config?.exposureRevision || '') !== exposureRevision) throw new Error('wallet_valuation_changed');
          for (let part = 0; part < parts.length; part++) captureNativeAlert(storage, { sourceId: `upbit-wallet:${id}:${part}`,
            sourceGroup: 'upbit-wallets', kind: 'wallet', text: parts[part], at, expiresAt: at + MAX_AGE });
        });
        captured ||= parts.length > 0;
      }
      await finish();
    } catch (error) { pending = true; retryMs = Math.max(retryMs, error.retryMs || 0); }
  }
  if (!current && !await storage.get(KEY)) await storage.put(KEY, baseline);
  if (captured) afterEnqueue();
  return { pending, retryMs };
}
