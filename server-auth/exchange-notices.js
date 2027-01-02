const NOTICE_CMS = "https://www.binance.com/bapi/composite/v1/public/cms/article";
const NOTICE_SOURCES = {
  upbit: "https://pub-info.upbit.com/api/v1/announcements?os=web&page=1&per_page=20&category=trade",
  bithumb: "https://gw.bithumb.com/feed/v2/customer-support/articles/notices/recent?count=20",
  binance_spot: `${NOTICE_CMS}/catalog/list/query?catalogId=48&pageNo=1&pageSize=50`,
  binance_futures: `${NOTICE_CMS}/catalog/list/query?catalogId=161&pageNo=1&pageSize=50`,
  binance_tags: "https://www.binance.com/bapi/apex/v1/public/apex/marketing/symbol/list",
};
const noticeSymbol = value => /^(?!.*[a-z])[\p{L}\p{N}]{1,30}$/u.test(value || "");
const noticeCode = value => /^(?:[a-f0-9]{32}|\d{9,15})$/.test(value || "");
const noticeClean = value => String(value || "").replace(/[\r\n\t]+/g, " ").trim();
const noticeUnique = values => [...new Set(values)].filter(noticeSymbol);
const DOMESTIC_NOTICE_MAX_AGE = 10 * 60000;
const domesticListingTitle = title => /신규\s*거래\s*지원|(?:원화|KRW|BTC|USDT)?\s*마켓.*(?:추가|상장)|원화.*거래\s*지원/.test(title)
  && !/이벤트|기념|에어드[랍롭]|보상|당첨|점검|입출금|입금|출금|유의|거래\s*지원\s*종료|상장\s*폐지|일정\s*변경|시간\s*변경|거래\s*(?:개시|시작|오픈).*변경/.test(title);
const domesticRevision = item => JSON.stringify([item.title, item.listed_at || item.modifyDateTime || "", item.first_listed_at || item.publicationDateTime || ""]);
const domesticFresh = (item, source, old, now) => {
  const published = noticePublished(item, source);
  return old.checkedAt && published >= old.startedAt && published <= now + 60000 && now - published <= DOMESTIC_NOTICE_MAX_AGE;
};
const noticeTickers = text => noticeUnique([...text.matchAll(/\(([\p{L}\p{N}]{1,30})\)/gu)].map(match => match[1]));
const noticePairs = text => noticeUnique([...text.matchAll(/(?<![\p{L}\p{N}])([\p{L}\p{N}]{1,30}?)\s*\/?\s*USDT\b/gu)].map(match => match[1]));
const upbitNoticeIdentity = item => /^(?:\d{1,16}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(String(item.uuid || "")) ? String(item.uuid).toLowerCase() : String(item.id);

function noticeUnescape(value) {
  return String(value || "").replace(/&(?:amp|lt|gt|quot|apos|nbsp);|&#(?:x[0-9a-f]+|\d+);/gi, entity => {
    const named = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": " " };
    if (named[entity.toLowerCase()]) return named[entity.toLowerCase()];
    const hex = entity[2].toLowerCase() === "x", value = parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : "";
  });
}

function noticePlain(html) {
  return noticeUnescape(String(html || "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

export function exchangeNoticeLines(body) {
  if (typeof body !== "string") return [];
  try {
    const tree = JSON.parse(body), lines = [];
    const walk = (node, depth = 0) => {
      if (depth > 40 || !node || typeof node !== "object") return "";
      if (node.node === "text") return String(node.text || "");
      const value = (Array.isArray(node.child) ? node.child : []).map(child => walk(child, depth + 1)).join("");
      return value + (/^(p|li|tr|br|h[1-6])$/.test(node.tag || "") ? "\n" : /^(td|th)$/.test(node.tag || "") ? " | " : "");
    };
    lines.push(...walk(tree).split(/\n+/).map(noticePlain).filter(Boolean));
    if (lines.length) return lines;
  } catch { /* Some official announcements still use HTML rather than the CMS tree. */ }
  return body.replace(/<\/(?:p|li|tr|h[1-6])>|<br\s*\/?\s*>/gi, "\n").split(/\n+/).map(noticePlain).filter(Boolean);
}

function noticePublished(item, source) {
  if (source.startsWith("binance")) return Number(item.publishDate || item.releaseDate) || 0;
  if (source === "bithumb") return Date.parse(String(item.publicationDateTime || "").replace(" ", "T") + "+09:00") || 0;
  return Date.parse(item.first_listed_at || item.listed_at) || 0;
}

function noticeEvent(source, item, kind, symbols, now, detail = "") {
  if (!symbols.length) return null;
  const id = source === "upbit" ? upbitNoticeIdentity(item) : source === "bithumb" ? String(item.id) : String(item.code);
  const url = source === "upbit" ? `https://www.upbit.com/service_center/notice?id=${id}`
    : source === "bithumb" ? `https://feed.bithumb.com/notice/${id}` : `https://www.binance.com/en/support/announcement/detail/${id}`;
  return { id: `${source}:${id}:${kind}`, source, kind, symbols, title: noticeClean(item.title).slice(0, 400), url,
    publishedAt: noticePublished(item, source), detectedAt: now, detail: detail.slice(0, 700) };
}

export function parseExchangeNotice(source, item, now = Date.now()) {
  const title = noticeClean(item?.title), body = typeof item?.body === "string" ? item.body : "";
  if (!title || /취소|철회|\b(?:cancel(?:led|lation)?|postponed)\b/i.test(title)) return [];
  let kind, symbols = [], detail = "";
  if (["upbit", "bithumb"].includes(source) && !domesticListingTitle(title)) return [];
  if (source === "upbit") {
    if (!/신규\s*거래\s*지원|마켓.*(?:디지털\s*자산\s*)?추가/.test(title)) return [];
    const candidates = noticeTickers(title);
    // Each asset can have a different quote market in the same announcement.
    const marketTables = [...body.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].filter(match => /마켓/.test(noticePlain(match[1])));
    if (marketTables.length) {
      for (const table of marketTables) {
        let marketColumn = 1, assetColumn = 0;
        for (const row of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
          const cells = [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(match => noticePlain(match[1]));
          const header = cells.findIndex(cell => /^(?:거래\s*)?(?:지원\s*)?마켓$/.test(cell));
          if (header >= 0) {
            marketColumn = header;
            const asset = cells.findIndex(cell => /디지털\s*자산|자산명|종목|코인/.test(cell));
            if (asset >= 0) assetColumn = asset;
            continue;
          }
          if (/\bKRW\b|원화/.test(cells[marketColumn] || "")) symbols.push(...noticeTickers(cells[assetColumn] || "").filter(symbol => candidates.includes(symbol)));
        }
      }
    } else if (/\bKRW\b|원화/.test(title)) symbols = candidates;
    kind = "upbit_krw_listing";
  } else if (source === "bithumb") {
    if (!/원화\s*(?:마켓\s*)?(?:추가|상장|신규\s*거래\s*지원|거래\s*지원)|\bKRW\b.*(?:추가|상장|거래\s*지원)/.test(title)
      || /이벤트|기념|에어드랍/.test(title) || item.categoryName1 === "이벤트") return [];
    symbols = noticeTickers(title); kind = "bithumb_krw_listing";
  } else if (source === "binance_spot") {
    if (!/\b(?:list(?:ing|s)?|spot trading pairs|open trading)\b/i.test(title)
      || /\b(?:futures|margin|options|convert|loan|collateral|bstocks)\b|\bBinance Alpha\b/i.test(title)) return [];
    const lines = exchangeNoticeLines(body);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (!/\b(?:open|start|enable|commence|launch)\w*\s+(?:spot\s+)?trading\b|\bnew spot trading pairs?\b/i.test(line)
        || /\b(?:futures|margin|perpetual|options|bots?)\b/i.test(line)) continue;
      symbols.push(...noticePairs(line));
      if (!symbols.length && /\btrading against\b[^.]*\bUSDT\b/i.test(line) && noticeTickers(title).length === 1) symbols.push(...noticeTickers(title));
      if (/\b(?:following|below)\b/i.test(line)) for (const next of lines.slice(index + 1, index + 4)) {
        if (/\b(?:margin|futures|bots?|deposit|withdraw)\b/i.test(next)) break;
        symbols.push(...noticePairs(next));
      }
      if (!detail) detail = line;
    }
    kind = "binance_usdt_listing";
  } else if (source === "binance_futures") {
    if (!/^Binance Futures\b.*\b(?:delist|delisting)\b/i.test(title)) return [];
    const lines = exchangeNoticeLines(body);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (!/\b(?:will (?:delist|close|conduct|settle)|automatic settlements?|delisting time)\b/i.test(line)) continue;
      let section = line;
      if (/\b(?:following|below)\b/i.test(line)) section += " " + lines.slice(index + 1, index + 5).join(" ");
      const pairs = noticePairs(section);
      const times = [...section.matchAll(/(20\d{2}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::\d{2})?\s*\(UTC\)/g)]
        .map(match => Date.parse(`${match[1]}T${match[2]}:00Z`)).filter(Number.isFinite);
      if (pairs.length && (!times.length || times.some(at => at > now))) { symbols.push(...pairs); if (!detail) detail = section; }
    }
    kind = "binance_usdt_futures_delisting";
  } else return [];
  const event = noticeEvent(source, item, kind, noticeUnique(symbols), now, detail);
  return event ? [event] : [];
}

async function noticeJson(url, fetcher, signal = AbortSignal.timeout(7000), limit = 3000000) {
  const response = await fetcher(url, { redirect: "manual", signal, headers: { Accept: "application/json", lang: "en" } });
  if (!response.ok) {
    const error = new Error(`notice_http_${response.status}`);
    if (response.status === 429) error.retryMs = noticeRetryDelay(response);
    await response.body?.cancel();
    throw error;
  }
  const reader = response.body.getReader(), decoder = new TextDecoder(); let text = "", size = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength; if (size > limit) throw new Error("notice_response_limit");
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode(); return JSON.parse(text);
  } finally { await reader.cancel().catch(() => {}); }
}

export function noticeRetryDelay(response) {
  const retry = response.headers.get("Retry-After");
  const ms = Number.isFinite(Number(retry)) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
  return Math.max(10000, ms || 0);
}

const NOTICE_SPACING_MS = 1200;
export function createUpbitNoticeFetcher(fetcher, { now = Date.now, wait, onLimit, resumeAt, backgroundWait } = {}) {
  let nextAt = 0, lastKind = "", lastStart = 0, urgent = 0, lastBackground = 0;
  const starts = [];
  const pause = wait || ((ms, signal) => new Promise((resolve, reject) => {
    const done = () => { signal?.removeEventListener("abort", abort); resolve(); };
    const timer = setTimeout(done, ms);
    const abort = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); reject(signal.reason); };
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  }));
  const dispatch = async (url, options, parsed, background) => {
    const host = parsed.hostname;
    // Recheck priority on every wakeup, not just when the request first joins the queue.
    for (;;) {
      const clock = now();
      let delay = Math.max(nextAt, resumeAt?.() || 0) - clock;
      if (background) {
        const reserved = backgroundWait?.(clock, NOTICE_SPACING_MS, lastBackground) || 0;
        delay = Math.max(delay, reserved, urgent ? 250 : 0);
      }
      if (delay <= 0) break;
      await pause(delay, options.signal);
    }
    options.signal?.throwIfAborted();
    const at = now(), previousKind = lastKind, gapMs = lastKind ? at - lastStart : null;
    const kind = /\/announcements\/[^/]+$/.test(parsed.pathname) ? "detail"
      : parsed.searchParams.get("category") === "all" ? "all" : "trade";
    while (starts.length && starts[0] <= at - 60000) starts.shift();
    starts.push(at);
    const requests = starts.length;
    lastKind = kind;
    lastStart = at;
    if (background) lastBackground = at;
    nextAt = at + NOTICE_SPACING_MS;
    const response = await fetcher(url, options);
    if (response.status === 429) {
      const limitedAt = now();
      nextAt = Math.max(nextAt, limitedAt + noticeRetryDelay(response));
      // Do not retain headers, notice identifiers, query strings or response bodies.
      onLimit?.({ at: limitedAt, source: host === "pub-info.upbit.com" ? "pub_info" : "api_manager",
        kind, previousKind, gapMs, requests, retryHeader: response.headers.has("Retry-After"), until: nextAt });
    }
    return response;
  };
  return async (url, options = {}, priority = "alert") => {
    const parsed = new URL(url);
    if (!["pub-info.upbit.com", "api-manager.upbit.com"].includes(parsed.hostname)) return fetcher(url, options);
    if (priority === "background") return dispatch(url, options, parsed, true);
    urgent++;
    try { return await dispatch(url, options, parsed, false); }
    finally { urgent--; }
  };
}

export async function readUpbitFeed(fetcher, signal, useBackup = false) {
  const endpoint = NOTICE_SOURCES.upbit.replace('category=trade', 'category=all');
  const url = useBackup ? endpoint.replace("pub-info.", "api-manager.") : endpoint;
  const rows = noticeList(await noticeJson(url, fetcher, signal, 256000), "upbit");
  if (rows.length > 20 || new Set(rows.map(upbitNoticeIdentity)).size !== rows.length) throw new Error("notice_feed_invalid");
  // Do not let changing badge flags trigger storage transactions.
  return rows.map(({ id, uuid, title, first_listed_at, listed_at }) => ({ id, uuid, title, first_listed_at, listed_at }));
}

export async function collectUpbitListingSource(fetcher = fetch, previous = null,
  { wait = ms => new Promise(resolve => setTimeout(resolve, ms)), preferredHost = "", knownIds = [], seedRows = null, seedCheckedAt = 0, latestFeed, liveFetcher = fetcher } = {}) {
  const signal = AbortSignal.timeout(30000);
  const cached = new Map((previous?.notices || []).map(row => [String(row.id), row]));
  const known = new Set([...knownIds, ...cached.keys()]);
  let nextAt = 0;
  const read = async (url, limit) => {
    const delay = Math.max(0, nextAt - Date.now());
    if (delay) await wait(delay);
    signal.throwIfAborted();
    nextAt = Date.now() + 1000;
    return noticeJson(url, fetcher, signal, limit);
  };
  let lastError;
  const hosts = ["pub-info.upbit.com", "api-manager.upbit.com"];
  if (preferredHost === hosts[1]) hosts.reverse();
  for (const host of hosts) {
    const endpoint = `https://${host}/api/v1/announcements`;
    try {
      const rows = new Map();
      let incomplete = false, caughtUp = false, rateError = null, fallbackError = "";
      for (const page of [1, 2, 3]) {
        if (page > 1 && caughtUp) break;
        try {
          const seedFresh = host === hosts[0] && page === 1 && Array.isArray(seedRows) && seedRows.length > 0
            && seedRows.length <= 20 && seedCheckedAt > 0 && seedCheckedAt <= Date.now() + 10000 && Date.now() - seedCheckedAt <= 60000;
          const payload = seedFresh ? { success: true, data: { notices: seedRows } }
            : await read(`${endpoint}?os=web&page=${page}&per_page=20&category=trade`, 256000);
          const notices = noticeList(payload, "upbit");
          if (!notices.length) throw new Error("notice_feed_empty");
          for (const item of notices) rows.set(String(item.id), item);
          if (notices.some(item => known.has(String(item.id)))) caughtUp = true;
        } catch (error) {
          if (page === 1) throw error;
          incomplete = true;
          if (error.retryMs) { rateError = error; break; }
        }
      }
      if (known.size && !caughtUp) incomplete = true;
      const eligible = () => [...rows.values()].filter(item => /신규 거래지원|마켓 디지털 자산 추가|마켓 오픈 이벤트/.test(item.title)
        && !/주년/.test(item.title) && /^\d{1,20}$/.test(String(item.id)))
        .sort((a, b) => Date.parse(b.first_listed_at || b.listed_at) - Date.parse(a.first_listed_at || a.listed_at)).slice(0, 12);
      const documents = new Map(), attempted = new Set();
      const loadBodies = async () => { for (const item of eligible()) {
        if (documents.has(String(item.id)) || attempted.has(String(item.id))) continue;
        const revision = String(item.listed_at || item.first_listed_at || ""), saved = cached.get(String(item.id));
        if (saved?.revision === revision && saved.title === item.title) {
          documents.set(String(item.id), saved);
          continue;
        }
        try {
          attempted.add(String(item.id));
          const shared = revision && liveDetails.get(liveFetcher)?.get(detailKey(item));
          const recent = shared && Date.now() - shared.at < 60000 ? await shared.promise.catch(() => null) : null;
          const payload = recent?.body?.trim() && recent.title === item.title
            && String(recent.listed_at || recent.first_listed_at) === revision
            ? { data: recent } : await read(`${endpoint}/${item.id}?os=web`, 512000);
          const detail = payload?.data;
          if (!detail || String(detail.id) !== String(item.id) || typeof detail.body !== "string"
            || !detail.body.trim() || !Number.isFinite(Date.parse(detail.first_listed_at || item.first_listed_at || item.listed_at)))
            throw new Error("notice_detail_invalid");
          documents.set(String(item.id), { id: String(item.id), title: detail.title || item.title, body: detail.body,
            first_listed_at: detail.first_listed_at || item.first_listed_at || item.listed_at, revision });
        } catch (error) {
          incomplete = true;
          if (error.retryMs) { rateError = error; break; }
        }
      } };
      if (!rateError) await loadBodies();
      if (!rateError) {
        try {
          // Only background reconciliation can reuse the all-category page, never the alert poll.
          const feed = latestFeed?.(), age = Date.now() - feed?.at;
          const fresh = feed?.source === (host === "pub-info.upbit.com" ? "pub_info" : "api_manager")
            && age >= 0 && age <= Math.min(20000, Math.max(5000, feed.intervalMs || 0)) && feed.rows?.length;
          const all = fresh ? feed.rows : noticeList(await read(`${endpoint}?os=web&page=1&per_page=20&category=all`, 256000), "upbit");
          for (const item of all) {
            const id = String(item.id);
            if (fresh && rows.has(id) && Date.parse(item.listed_at || item.first_listed_at) <=
                Date.parse(rows.get(id).listed_at || rows.get(id).first_listed_at)) continue;
            rows.set(id, item);
          }
          await loadBodies();
        } catch (error) {
          fallbackError = /^notice_http_\d{3}$/.test(error?.message || "") ? error.message : "notice_fallback_unavailable";
        }
      }
      const notices = eligible().map(item => documents.get(String(item.id))).filter(Boolean);
      if (eligible().length && !notices.length) throw rateError || new Error("notice_details_unavailable");
      return { version: 1, checkedAt: Date.now(), source: endpoint, incomplete, notices, fallbackError };
    } catch (error) {
      if (error.retryMs) throw error;
      lastError = error;
    }
  }
  throw lastError || new Error("upbit_listing_source_unavailable");
}

// Only live reads populate this cache. Alerts never queue behind a background request
// or reuse a completed result when retrying an incomplete or corrected notice.
const liveDetails = new WeakMap();
const detailKey = item => JSON.stringify([String(item.id), upbitNoticeIdentity(item), item.title, item.listed_at || item.first_listed_at]);

export async function upbitDetail(item, fetcher = fetch) {
  let cache = liveDetails.get(fetcher);
  if (!cache) liveDetails.set(fetcher, cache = new Map());
  const key = detailKey(item), existing = cache.get(key);
  if (existing?.pending) return existing.promise;
  const entry = { pending: true, at: Date.now(), promise: readLiveDetail(item, fetcher) };
  cache.delete(key);
  if (cache.size >= 12) cache.delete(cache.keys().next().value);
  cache.set(key, entry);
  try {
    const detail = await entry.promise;
    if (detail.body.length > 128000 && cache.get(key) === entry) cache.delete(key);
    return detail;
  } catch (error) {
    if (cache.get(key) === entry) cache.delete(key);
    throw error;
  } finally { entry.pending = false; }
}

async function readLiveDetail(item, fetcher) {
  if (!/^\d{1,16}$/.test(String(item.id))) throw new Error('notice_detail_invalid');
  const url = `https://pub-info.upbit.com/api/v1/announcements/${item.id}`;
  let response;
  try { response = await noticeJson(url, fetcher); }
  catch (error) {
    if (error.retryMs) throw error;
    response = await noticeJson(url.replace("pub-info.", "api-manager."), fetcher);
  }
  const detail = response?.data;
  if (!detail || upbitNoticeIdentity(detail) !== upbitNoticeIdentity(item) || typeof detail.body !== "string") throw new Error("notice_detail_invalid");
  return detail;
}

// Only trust an original, single-asset listing with an explicit quote list.
// A combined announcement may list different assets in different markets.
function confirmedKrwTitle(row) {
  if (row.body || !row.first_listed_at || (row.listed_at && row.listed_at !== row.first_listed_at)) return false;
  const title = noticeClean(row.title);
  const match = /^[가-힣a-zA-Z0-9 .&+'_-]{1,80}\(([A-Z0-9]{1,30})\)\s*신규\s*거래\s*지원(?:\s*안내)?\s*\(((?:KRW|BTC|USDT|원화)(?:\s*[,·]\s*(?:KRW|BTC|USDT)){0,2})\s*마켓\)$/.exec(title);
  return Boolean(match && /\bKRW\b|원화/.test(match[2]) && !/취소|철회|연기|변경|정정/.test(title));
}

export async function collectUpbitPoll(previous, rows, now, fetcher = fetch, prioritize = false) {
  const old = previous.upbit || {}, seen = old.seen || {}, items = [];
  const details = [];
  let pending = false, retryMs = 0;
  for (const row of [...rows].reverse()) {
    const id = upbitNoticeIdentity(row);
    if (seen[id] && (!old.revisions?.[id] || old.revisions[id] === domesticRevision(row))) continue;
    if (!domesticFresh(row, "upbit", old, now) || seen[row.id] && !old.revisions?.[id] || !noticeCandidate("upbit", row.title)) {
      items.push(row);
      continue;
    }
    if (!seen[id] && confirmedKrwTitle(row)) items.push(row);
    else details.push(row);
  }
  if (prioritize && items.length && details.length) {
    const ready = collectFastExchangeNotice(previous, "upbit", items, now, "fast_poll");
    if (ready.events.length) {
      return { ...ready, followUp: next => collectUpbitPoll(next, [...details].reverse(), now, fetcher) };
    }
  }
  for (const row of details) {
    try {
      const detail = await upbitDetail(row, fetcher);
      const published = noticePublished(detail, "upbit");
      if (!published || published > now + 60000) throw new Error("notice_date_invalid");
      if (!parseExchangeNotice("upbit", detail, now).length && !/\bBTC\b|\bUSDT\b/.test(noticePlain(detail.body))) throw new Error("notice_market_pending");
      items.push(detail);
    } catch (error) {
      pending = true;
      if (error.retryMs) { retryMs = error.retryMs; break; }
    }
  }
  const result = items.length ? collectFastExchangeNotice(previous, "upbit", items, now, "fast_poll") : { sources: {}, events: [] };
  if (pending) result.sources.upbit = { ...(result.sources.upbit || old), attemptedAt: now, error: "notice_market_pending" };
  return { ...result, pending, retryMs };
}

function noticeList(payload, source) {
  const rows = source === "upbit" ? payload?.data?.notices : source === "bithumb" ? payload?.data : payload?.data?.articles;
  const ok = source === "upbit" ? payload?.success === true : source === "bithumb" ? payload?.status === 200 : payload?.code === "000000";
  if (!ok || !Array.isArray(rows) || !rows.length || rows.length > 100 || rows.some(row => !row || typeof row.title !== "string"
    || (source.startsWith("binance") ? !noticeCode(row.code) : !/^\d{1,16}$/.test(String(row.id))))) throw new Error("notice_feed_invalid");
  return rows;
}

function noticeCandidate(source, title) {
  return source === "upbit" ? domesticListingTitle(title)
    : source === "bithumb" ? /원화|\bKRW\b/.test(title)
      : source === "binance_futures" ? /^Binance Futures\b.*\b(?:delist|delisting)\b/i.test(title)
        : /\b(?:list(?:ing|s)?|spot trading pairs|open trading)\b/i.test(title) && !/\b(?:futures|margin|options|convert|loan|collateral|bstocks)\b|\bBinance Alpha\b/i.test(title);
}

function noticeTagEvents(old, markets, now) {
  if (old.markets && Object.keys(markets).length < Object.keys(old.markets).length * 0.85) throw new Error("notice_tags_incomplete");
  const events = [];
  for (const [symbol, tagged] of Object.entries(markets)) if (old.markets && Object.hasOwn(old.markets, symbol) && old.markets[symbol] !== tagged) {
    const kind = tagged ? "binance_monitoring_added" : "binance_monitoring_removed";
    events.push({ id: `binance_tags:${symbol}:${kind}:${now}`, source: "binance_tags", kind, symbols: [symbol], detectedAt: now, publishedAt: 0,
      title: `Binance ${symbol}/USDT Monitoring Tag ${tagged ? "Added" : "Removed"}`, url: `https://www.binance.com/en/trade/${encodeURIComponent(symbol)}_USDT?type=spot`, detail: "공식 USDT 현물 종목의 Monitoring 태그 변경 확인" });
  }
  return events;
}

function noticeTagMarkets(payload) {
  noticeListForSource(payload, "binance_tags");
  const rows = payload.data.filter(row => row.quoteAsset === "USDT" && row.trading === 1 && !row.specialAsset && row.onlyFutures !== true);
  if (rows.length < 200 || rows.length > 3000 || rows.some(row => !noticeSymbol(row.baseAsset) || !Array.isArray(row.tags))
    || new Set(rows.map(row => row.baseAsset)).size !== rows.length) throw new Error("notice_tags_invalid");
  return Object.fromEntries(rows.map(row => [row.baseAsset, row.tags.includes("Monitoring")]));
}

export async function collectExchangeNotices(previous = {}, fetcher = fetch, now = Date.now(), relay = {}, skipSources = []) {
  const sources = { ...previous }, events = [];
  for (const [source, url] of Object.entries(NOTICE_SOURCES)) {
    if (skipSources.includes(source)) continue;
    const old = previous[source] || {};
    if (now - (old.attemptedAt || 0) < 55000) continue;
    const next = { ...old, attemptedAt: now, error: "" };
    try {
      const relayed = relay.sources?.[source];
      if (source.startsWith("binance") && relayed?.checkedAt > 0 && relayed.checkedAt >= (old.checkedAt || 0) && relayed.checkedAt <= now + 60000 && now - relayed.checkedAt <= 15 * 60000) {
        if (source === "binance_tags") {
          events.push(...noticeTagEvents(old, relayed.markets, relayed.checkedAt));
          Object.assign(next, { markets: relayed.markets, checkedAt: relayed.checkedAt, transport: "github_relay" });
        } else {
          const seen = { ...(old.seen || {}) };
          for (const entry of relayed.entries) {
            if (seen[entry.id]) continue;
            if (old.checkedAt && entry.publishedAt >= old.startedAt && now - entry.publishedAt <= 7 * 86400000) events.push(...entry.events);
            seen[entry.id] = now;
          }
          Object.assign(next, { checkedAt: relayed.checkedAt, transport: "github_relay", startedAt: old.startedAt || now,
            seen: Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 700)) });
        }
        sources[source] = next;
        continue;
      }
      let payload;
      try { payload = await noticeJson(url, fetcher); noticeListForSource(payload, source); }
      catch (error) {
        if (source !== "upbit" || error.retryMs) throw error;
        payload = await noticeJson(url.replace("pub-info.upbit.com", "api-manager.upbit.com"), fetcher);
        noticeListForSource(payload, source);
      }
      if (source === "binance_tags") {
        const markets = noticeTagMarkets(payload);
        events.push(...noticeTagEvents(old, markets, now));
        Object.assign(next, { markets, checkedAt: now, transport: "direct" });
      } else {
        if (source === "upbit" || source === "bithumb") {
          const result = source === "upbit" ? await collectUpbitPoll(previous, noticeList(payload, source), now, fetcher)
            : collectFastExchangeNotice(previous, source, noticeList(payload, source), now, "direct");
          events.push(...result.events);
          sources[source] = result.sources[source] || { ...old, attemptedAt: now, checkedAt: now, error: "" };
          continue;
        }
        const rows = noticeList(payload, source), seen = { ...(old.seen || {}) };
        let remaining = 8;
        for (const item of [...rows].reverse()) {
          const id = source === "upbit" ? upbitNoticeIdentity(item) : String(source.startsWith("binance") ? item.code : item.id);
          if (source === "upbit" && id !== String(item.id) && seen[String(item.id)]) { seen[id] = seen[String(item.id)]; continue; }
          if (seen[id]) continue;
          if (!old.checkedAt || !noticeCandidate(source, item.title)) { seen[id] = now; continue; }
          if (!remaining--) continue;
          let detail = item;
          if (source === "upbit") detail = await upbitDetail(item, fetcher);
          else if (source.startsWith("binance")) {
            const response = await noticeJson(`${NOTICE_CMS}/detail/query?articleCode=${id}`, fetcher);
            detail = response?.data;
            if (!detail || detail.code !== id || typeof detail.body !== "string") throw new Error("notice_detail_invalid");
          }
          const published = noticePublished(detail, source);
          if (!published || published > now + 60000) throw new Error("notice_date_invalid");
          // Do not replay old pinned articles first encountered after a restart or a feed outage.
          if (published >= old.startedAt && now - published <= 7 * 86400000) events.push(...parseExchangeNotice(source, detail, now));
          seen[id] = now;
        }
        Object.assign(next, { checkedAt: now, transport: "direct", startedAt: old.startedAt || now,
          seen: Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 700)) });
      }
    } catch (error) { next.error = /^notice_(?:http_\d+|feed_invalid|tags_invalid|tags_incomplete|detail_invalid|date_invalid|response_limit)$/.test(error.message) ? error.message : "notice_unavailable"; }
    sources[source] = next;
  }
  return { sources, events };
}

export function normalizeBithumbNotices(payload, now = Date.now()) {
  if (!Array.isArray(payload) || !payload.length || payload.length > 20) throw new Error("notice_feed_invalid");
  const rows = payload.map(item => {
    const url = new URL(item?.pc_url || "https://invalid.invalid"), match = url.pathname.match(/^\/notice\/(\d{1,16})$/);
    if (url.protocol !== "https:" || url.hostname !== "feed.bithumb.com" || url.username || url.password || !match
      || typeof item.title !== "string" || item.title.length > 1000 || !Array.isArray(item.categories) || item.categories.length > 10
      || item.categories.some(category => typeof category !== "string") || typeof item.published_at !== "string") throw new Error("notice_feed_invalid");
    const row = { id: match[1], title: item.title, categoryName1: item.categories.includes("이벤트") ? "이벤트" : item.categories[0] || "",
      publicationDateTime: item.published_at, modifyDateTime: typeof item.modified_at === "string" ? item.modified_at : item.published_at };
    const publishedAt = noticePublished(row, "bithumb");
    if (!publishedAt || publishedAt > now + 60000) throw new Error("notice_date_invalid");
    return row;
  });
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("notice_feed_invalid");
  return rows;
}

export async function resolveUpbitStreamNotice(message, fetcher = fetch, now = Date.now()) {
  if (message?.type !== "announcement" || !["CREATED", "UPDATED"].includes(message.event_type) || !['trade', 'wallet'].includes(message.category)) return null;
  const id = String(message.uuid || ""), url = new URL(message.url || "https://invalid.invalid");
  if (!/^(?:\d{1,16}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id)
    || url.protocol !== "https:" || !["upbit.com", "www.upbit.com"].includes(url.hostname) || url.pathname !== "/service_center/notice"
    || url.username || url.password || url.searchParams.get("id")?.toLowerCase() !== id.toLowerCase() || typeof message.title !== "string") throw new Error("notice_stream_invalid");
  const publishedAt = Date.parse(message.first_listed_at || message.listed_at);
  if (!publishedAt || publishedAt > now + 60000 || now - publishedAt > 7 * 86400000) throw new Error("notice_stream_invalid");
  if (typeof message.body === "string") return { id, uuid: id, title: message.title, body: message.body, first_listed_at: new Date(publishedAt).toISOString() };
  let payload;
  const endpointFeed = NOTICE_SOURCES.upbit.replace('category=trade', 'category=all');
  try { payload = await noticeJson(endpointFeed, fetcher); noticeList(payload, "upbit"); }
  catch (error) {
    if (error.retryMs) throw error;
    payload = await noticeJson(endpointFeed.replace("pub-info.upbit.com", "api-manager.upbit.com"), fetcher); noticeList(payload, "upbit");
  }
  const row = payload.data.notices.find(item => upbitNoticeIdentity(item) === id.toLowerCase());
  if (!row) throw new Error("notice_stream_body_pending");
  const endpoint = `https://pub-info.upbit.com/api/v1/announcements/${row.id}`;
  let detail;
  try { detail = (await noticeJson(endpoint, fetcher)).data; }
  catch (error) {
    if (error.retryMs) throw error;
    detail = (await noticeJson(endpoint.replace("pub-info.upbit.com", "api-manager.upbit.com"), fetcher)).data;
  }
  if (!detail || upbitNoticeIdentity(detail) !== id.toLowerCase() || typeof detail.body !== "string") throw new Error("notice_detail_invalid");
  return detail;
}

export function collectFastExchangeNotice(previous = {}, source, rows, now = Date.now(), transport = source === "upbit" ? "websocket" : "fast_poll") {
  if (!["upbit", "bithumb"].includes(source) || !Array.isArray(rows) || !rows.length || rows.length > 20) throw new Error("notice_feed_invalid");
  const old = previous[source] || {}, seen = { ...(old.seen || {}) }, events = [];
  const revisions = { ...(old.revisions || {}) }, announced = { ...(old.announced || {}) };
  for (const item of rows) {
    const id = source === "upbit" ? upbitNoticeIdentity(item) : String(item.id);
    if (source === "upbit" && id !== String(item.id) && seen[item.id] && !revisions[id]) { seen[id] = seen[item.id]; continue; }
    if (seen[id] && (!revisions[id] || revisions[id] === domesticRevision(item))) continue;
    if (domesticFresh(item, source, old, now)) for (const event of parseExchangeNotice(source, item, now)) {
      const sent = announced[id] || [], symbols = event.symbols.filter(symbol => !sent.includes(symbol));
      if (!symbols.length) continue;
      events.push({ ...event, symbols, id: sent.length ? event.id + ":" + symbols.join(",") : event.id });
      announced[id] = [...new Set([...sent, ...symbols])];
    }
    seen[id] = now;
    revisions[id] = domesticRevision(item);
  }
  return { events, sources: { [source]: { ...old, attemptedAt: now, checkedAt: now, error: "", transport,
    startedAt: old.startedAt || now, seen: Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 700)),
    revisions: Object.fromEntries(Object.keys(revisions).filter(id => seen[id] >= now - 86400000).map(id => [id, revisions[id]])),
    announced: Object.fromEntries(Object.keys(announced).filter(id => seen[id] >= now - 86400000).map(id => [id, announced[id]])) } } };
}

export async function buildBinanceNoticeRelay(fetcher = fetch, now = Date.now()) {
  const sources = {}, errors = {};
  for (const source of ["binance_spot", "binance_futures", "binance_tags"]) try {
    const payload = await noticeJson(NOTICE_SOURCES[source], fetcher);
    if (source === "binance_tags") { sources[source] = { checkedAt: now, markets: noticeTagMarkets(payload) }; continue; }
    const entries = [], rows = noticeList(payload, source); let details = 0;
    for (const item of rows) {
      if (!noticeCandidate(source, item.title)) { entries.push({ id: item.code, publishedAt: 0, events: [] }); continue; }
      if (details++ >= 20) continue;
      const response = await noticeJson(`${NOTICE_CMS}/detail/query?articleCode=${item.code}`, fetcher), article = response?.data;
      if (response?.code !== "000000" || article?.code !== item.code || typeof article.body !== "string") throw new Error("notice_detail_invalid");
      const publishedAt = noticePublished(article, source);
      if (!publishedAt || publishedAt > now + 60000) throw new Error("notice_date_invalid");
      entries.push({ id: item.code, publishedAt, events: now - publishedAt <= 7 * 86400000 ? parseExchangeNotice(source, article, now) : [] });
    }
    sources[source] = { checkedAt: now, entries };
  } catch (error) { errors[source] = /^notice_[a-z_0-9]+$/.test(error.message) ? error.message : "notice_unavailable"; }
  return { version: 1, sources, errors };
}

export function normalizeBinanceNoticeRelay(value, now = Date.now()) {
  if (value?.version !== 1 || !value.sources || typeof value.sources !== "object"
    || new TextEncoder().encode(JSON.stringify(value)).byteLength > 120000) throw new Error("notice_relay_invalid");
  const sources = {};
  for (const [source, row] of Object.entries(value.sources)) {
    if (!["binance_spot", "binance_futures", "binance_tags"].includes(source) || !Number.isSafeInteger(row?.checkedAt)
      || row.checkedAt <= 0 || row.checkedAt > now + 60000 || now - row.checkedAt > 15 * 60000) throw new Error("notice_relay_invalid");
    if (source === "binance_tags") {
      const entries = Object.entries(row.markets || {});
      if (entries.length < 200 || entries.length > 3000 || entries.some(([symbol, tagged]) => !noticeSymbol(symbol) || typeof tagged !== "boolean")) throw new Error("notice_relay_invalid");
      sources[source] = { checkedAt: row.checkedAt, markets: Object.fromEntries(entries) };
    } else {
      if (!Array.isArray(row.entries) || !row.entries.length || row.entries.length > 100 || new Set(row.entries.map(entry => entry.id)).size !== row.entries.length) throw new Error("notice_relay_invalid");
      const entries = row.entries.map(entry => {
        if (!noticeCode(entry.id) || !Number.isSafeInteger(entry.publishedAt) || entry.publishedAt < 0 || entry.publishedAt > now + 60000
          || !Array.isArray(entry.events) || entry.events.length > 1) throw new Error("notice_relay_invalid");
        const kind = source === "binance_spot" ? "binance_usdt_listing" : "binance_usdt_futures_delisting";
        const events = entry.events.map(event => {
          if (event.source !== source || event.kind !== kind || event.id !== `${source}:${entry.id}:${kind}` || event.publishedAt !== entry.publishedAt
            || event.detectedAt !== row.checkedAt || event.url !== `https://www.binance.com/en/support/announcement/detail/${entry.id}`
            || event.symbols?.length > 100 || typeof event.title !== "string" || event.title.length > 400 || typeof event.detail !== "string" || event.detail.length > 700) throw new Error("notice_relay_invalid");
          exchangeNoticeText(event);
          return { id: event.id, source, kind, symbols: [...event.symbols], publishedAt: event.publishedAt, detectedAt: event.detectedAt, url: event.url, title: event.title, detail: event.detail };
        });
        return { id: entry.id, publishedAt: entry.publishedAt, events };
      });
      sources[source] = { checkedAt: row.checkedAt, entries };
    }
  }
  if (!Object.keys(sources).length) throw new Error("notice_relay_empty");
  return { version: 1, sources };
}

function noticeListForSource(payload, source) {
  if (source !== "binance_tags") return noticeList(payload, source);
  if (payload?.code !== "000000" || !Array.isArray(payload.data) || !payload.data.length) throw new Error("notice_tags_invalid");
}

const NOTICE_SPOT_EXCHANGES = [['binance', '바이낸스', 'USDT'], ['coinbase', '코인베이스', 'USD'], ['robinhood', '로빈후드', 'USD'],
  ['bybit', '바이비트', 'USDT'], ['bitget', '비트겟', 'USDT'], ['gateio', '게이트아이오', 'USDT']];
const NOTICE_LISTING_INTERVAL_SECONDS = 3600;
const NOTICE_CAP_INTERVAL_SECONDS = 300;
const NOTICE_CAP_MAX_AGE_SECONDS = 6 * 3600;

export function indexNoticeSpotListings(market, { previousCaps = null, previousListings = null } = {}) {
  if (!market?.boards) return null;
  const identity = globalThis.BlockscopeComparisonIdentity;
  const index = { native: new Map(), asset: new Map(), canonical: new Map(), available: new Set() };
  const append = (map, key, row) => { if (!map.has(key)) map.set(key, []); map.get(key).push(row); };
  const compact = (row, info, board) => {
    const value = Object.fromEntries(['symbol', 'compareSymbol', 'pair', 'exchange', 'englishName', 'koreanName', 'nameKeys',
      'coingeckoId', 'marketIdentityVerified', 'assetIdentityConflict', 'paprikaId', 'spotTradingStartAt', 'spotTradingEndAt', 'spotListingDate', 'listingObservedAt', 'listingRetained']
      .filter(key => row[key] !== undefined).map(key => [key, row[key]]));
    // Preserve identity evidence without retaining descriptions, prices or the full snapshot.
    value.comparisonIdentity = { contracts: identity?.contracts(row, info, board) || row.comparisonIdentity?.contracts || [] };
    return value;
  };
  const domestic = new Map();
  for (const row of market.boards.upbit || []) if (row?.symbol && !domestic.has(row.symbol)) domestic.set(row.symbol, row);
  for (const symbol of new Set([...domestic.keys(), ...Object.keys(market.coinInfo || {})])) {
    const info = market.coinInfo?.[symbol], row = domestic.get(symbol);
    if (row || info?.englishName) index.canonical.set(symbol, compact({ ...info, ...row, symbol,
      koreanName: row?.koreanName || info?.koreanName }, info, 'upbit'));
  }
  const generation = Number(market.generatedAt) || 0, inventory = {};
  for (const [exchange, , quote] of NOTICE_SPOT_EXCHANGES) {
    const old = previousListings?.[exchange];
    const oldRows = Array.isArray(old?.rows) ? old.rows : [];
    const nextAttemptAt = Number(old?.nextAttemptAt) || (Number(old?.attemptedAt) || 0) + (old?.delayed ? 300 : NOTICE_LISTING_INTERVAL_SECONDS);
    const refresh = !oldRows.length || !(old?.checkedAt > 0) || old.checkedAt > generation + 60 || generation >= nextAttemptAt;
    const rows = refresh && Array.isArray(market.boards[exchange]) ? market.boards[exchange] : [];
    const removed = { ...(old?.removed || {}) };
    const status = market.spotMarketStatus?.[exchange];
    const failed = refresh && (!rows.length || Boolean(status?.listingsError || status?.usePublicFeed || market.refreshIssues?.[exchange]
      || market.refreshIssues?.[`${exchange}_spot`] || exchange === 'robinhood' && market.robinhoodRefresh?.error?.startsWith('robinhood_listings_failed')));
    const retained = new Map(oldRows.filter(row => row?.pair === `${row.symbol}/${quote}`)
      .map(row => [row.pair, { ...row, listingRetained: refresh || Boolean(row.listingRetained) }]));
    const baseline = new Map(retained), observed = new Set(), conflicts = new Set();
    const endings = market.spotTradingEnds?.[exchange] || {};
    const scheduled = market.scheduledDelistings?.[exchange] || {};
    const endAt = row => {
      const exact = Number(endings[row.pair]?.at || row.spotTradingEndAt);
      if (exact > 0 && Number.isFinite(exact)) return exact;
      const deadline = scheduled[row.symbol]?.deadline;
      return /^\d{4}-\d{2}-\d{2}$/.test(deadline || '') ? Date.parse(`${deadline}T23:59:59Z`) / 1000 : 0;
    };
    for (const row of rows) {
      if (!noticeSymbol(row?.symbol) || row.exchange && row.exchange !== exchange || row.pair !== `${row.symbol}/${quote}`
        || row.contractId || row.contractType || row.assetIdentityConflict || row.tradingEnabled === false) continue;
      if (observed.has(row.pair)) {
        conflicts.add(row.pair);
        if (baseline.has(row.pair)) retained.set(row.pair, baseline.get(row.pair)); else retained.delete(row.pair);
        continue;
      }
      observed.add(row.pair);
      const end = endAt(row);
      if (end > 0 && end <= generation) { removed[row.pair] = Math.max(removed[row.pair] || 0, end); retained.delete(row.pair); continue; }
      if (removed[row.pair]) {
        if (failed || generation <= removed[row.pair]) continue;
        delete removed[row.pair];
      }
      const candidate = compact(row, market.coinInfo?.[row.symbol], exchange);
      candidate.spotTradingEndAt = end || (failed ? retained.get(row.pair)?.spotTradingEndAt : undefined);
      candidate.listingObservedAt = failed ? retained.get(row.pair)?.listingObservedAt || 0 : generation;
      candidate.listingRetained = failed;
      retained.set(row.pair, candidate);
    }
    let ended = false;
    // Confirmed deadlines apply on every snapshot, even between hourly preparations.
    for (const [pair, row] of retained) {
      const end = endAt(row);
      if (end > 0 && row.spotTradingEndAt !== end) { row.spotTradingEndAt = end; ended = true; }
      if (end > 0 && end <= generation) { retained.delete(pair); removed[pair] = Math.max(removed[pair] || 0, end); ended = true; }
    }
    inventory[exchange] = refresh
      ? { version: 1, generation, checkedAt: failed || conflicts.size ? Number(old?.checkedAt) || 0 : generation,
        attemptedAt: generation, nextAttemptAt: generation + (failed || conflicts.size ? 300 : NOTICE_LISTING_INTERVAL_SECONDS),
        delayed: failed || conflicts.size > 0, rows: [...retained.values()], removed }
      : { ...old, generation: ended ? generation : old.generation, nextAttemptAt, rows: [...retained.values()], removed };
    if (retained.size) index.available.add(exchange);
    for (const candidate of retained.values()) {
      const symbol = candidate.symbol;
      append(index.native, `${exchange}:${symbol}`, candidate);
      const asset = identity?.symbol(candidate, exchange) || symbol;
      if (asset !== symbol && !index.canonical.has(asset)) index.canonical.set(asset, { ...candidate, symbol: asset, exchange: 'upbit', pair: `${asset}/KRW` });
      append(index.asset, `${exchange}:${asset}`, candidate);
    }
  }
  const preparedAt = Number(market.generatedAt) || 0;
  let caps = previousCaps;
  if (!caps || !(caps.native instanceof Map) || !(caps.asset instanceof Map) || !Number.isFinite(caps.preparedAt) || caps.preparedAt <= 0 || caps.preparedAt > preparedAt + 60
    || preparedAt >= Math.min(caps.nextAttemptAt || Infinity, caps.preparedAt + NOTICE_CAP_INTERVAL_SECONDS)) {
    caps = { preparedAt, native: new Map(), asset: new Map() };
    const seen = new Set(), positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
    const eokFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
    const smallEokFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 4 });
    const fx = positive(market.fxUsdKrw);
    const add = record => {
      seen.add(`${record.exchange}:${record.symbol}`);
      append(caps.native, record.symbol, record);
      append(caps.asset, identity?.symbol(record, record.exchange) || record.symbol, record);
    };
    for (const [exchange, , quote] of [['upbit', '', 'KRW'], ['bithumb', '', 'KRW'], ...NOTICE_SPOT_EXCHANGES]) {
      for (const row of Array.isArray(market.boards[exchange]) ? market.boards[exchange] : []) {
        if (!noticeSymbol(row?.symbol) || row.pair !== `${row.symbol}/${quote}` || row.exchange && row.exchange !== exchange
          || row.contractId || row.contractType || row.tradingEnabled === false || row.assetIdentityConflict || row.marketIdentityVerified === false || row.supplyIdentityVerified === false
          || typeof row.capSource !== 'string' || !row.capSource || /missing|failed|futures|fdv|fully.diluted|estimate/i.test(row.capSource)) continue;
        const degraded = Boolean(row.capStale || row.priceStale || market.refreshIssues?.[exchange] || market.refreshIssues?.[`${exchange}_spot`]);
        if (degraded && row.capUpdatedAt == null) continue;
        const observedAt = row.capUpdatedAt == null ? preparedAt : Number(row.capUpdatedAt);
        if (!(observedAt > 0 && observedAt <= preparedAt + 60) || preparedAt - observedAt > NOTICE_CAP_MAX_AGE_SECONDS) continue;
        const usd = positive(row.marketCapUsd), krw = positive(row.marketCapKrw);
        const valueKrw = krw || (usd && fx ? positive(usd * fx) : null);
        if (!valueKrw) continue;
        const eok = valueKrw / 100000000;
        const label = eok < 0.0001 ? '<0.0001' : (eok < 1 ? smallEokFormat : eokFormat).format(eok);
        add({ ...compact(row, market.coinInfo?.[row.symbol], exchange), exchange, valueKrw, observedAt,
          display: `시총 약 ${label}억원${row.capSource === 'spot_coinmarketcap_reported' ? ' (참고)' : ''}`,
          previous: degraded });
      }
    }
    // A temporary missing source may retain its old value, but never a renewed source clock.
    for (const records of previousCaps?.native instanceof Map ? previousCaps.native.values() : []) for (const record of records) {
      if (!seen.has(`${record.exchange}:${record.symbol}`) && record.observedAt > 0 && record.observedAt <= preparedAt + 60
        && preparedAt - record.observedAt <= NOTICE_CAP_MAX_AGE_SECONDS) add({ ...record, previous: true });
    }
    const records = [...caps.native.values()].flat();
    caps.retryNeeded = !records.length || records.some(row => row.previous);
    caps.nextAttemptAt = preparedAt + NOTICE_CAP_INTERVAL_SECONDS;
  }
  return { generatedAt: market.generatedAt, spotMarketStatus: market.spotMarketStatus,
    robinhoodRefresh: { error: market.robinhoodRefresh?.error }, noticeSpotIndex: index, noticeSpotInventory: inventory, noticeMarketCaps: caps };
}

function noticeKoreanName(event, symbol, fallback) {
  if (/[가-힣]/.test(fallback || '')) return fallback;
  return String(event.title || '').match(new RegExp('([가-힣][가-힣\\s.-]{0,79})\\s*\\(' + symbol + '\\)'))?.[1]?.trim() || fallback;
}

function noticeAssetIdentity(event, symbol, index) {
  const entry = index.canonical.get(symbol);
  return entry ? { ...entry, koreanName: noticeKoreanName(event, symbol, entry.koreanName) } : null;
}

function noticeSpotListings(event, source, now) {
  const market = source?.noticeSpotIndex ? source : indexNoticeSpotListings(source);
  const age = now - Number(market?.generatedAt) * 1000;
  if (!market?.noticeSpotIndex) return {};
  const identity = globalThis.BlockscopeComparisonIdentity, result = {};
  const index = market.noticeSpotIndex;
  for (const symbol of event.symbols) {
    const canonical = noticeAssetIdentity(event, symbol, index);
    const assetKey = canonical?.englishName && identity ? identity.symbol(canonical, 'upbit') : symbol;
    const labels = []; let incomplete = false;
    for (const [exchange, label, quote] of NOTICE_SPOT_EXCHANGES) {
      const status = market.spotMarketStatus?.[exchange];
      const record = market.noticeSpotInventory?.[exchange];
      const previous = !Number.isFinite(age) || age < -60000 || age > (NOTICE_LISTING_INTERVAL_SECONDS + 900) * 1000
        || record?.delayed || now / 1000 > (record?.nextAttemptAt || Infinity) + 900 || status?.usePublicFeed || status?.listingsError
        || (exchange === 'robinhood' && market.robinhoodRefresh?.error?.startsWith('robinhood_listings_failed'));
      if (!index.available.has(exchange)) { incomplete = true; continue; }
      if (previous) incomplete = true;
      const rows = [...new Set([...(index.native.get(`${exchange}:${symbol}`) || []),
        ...(canonical?.englishName ? index.asset.get(`${exchange}:${assetKey}`) || [] : [])])];
      const matches = rows.filter(row => {
        if (!row || row.exchange && row.exchange !== exchange || row.pair !== `${row.symbol}/${quote}`
          || row.contractId || row.contractType || row.assetIdentityConflict || row.tradingEnabled === false) return false;
        if (Number(row.listingObservedAt) > now / 1000 + 60) return false;
        if (row.symbol !== symbol && !(canonical?.englishName && identity && identity.symbol(row, exchange) === assetKey)) return false;
        const end = Number(row.spotTradingEndAt || market.spotTradingEnds?.[exchange]?.[row.pair]?.at);
        if (end > 0 && end * 1000 <= now) return false;
        if (Number(row.spotTradingStartAt) * 1000 > now || /^\d{4}-\d{2}-\d{2}$/.test(row.spotListingDate || '')
          && row.spotListingDate > new Date(now + 9 * 3600000).toISOString().slice(0, 10)) return false;
        if (canonical?.englishName && row.englishName && identity) return identity.matches(canonical,
          { ...row, comparisonIdentity: { ...row.comparisonIdentity, officialName: true } },
          { baseBoard: 'upbit', referenceBoard: exchange });
        return row.symbol === symbol;
      });
      if (matches.length === 1) labels.push(`${label}(${quote}${previous || matches[0].listingRetained ? '·이전 확인' : ''})`);
      else if (matches.length > 1) incomplete = true;
    }
    result[symbol] = labels.length ? labels.join(' · ') + (incomplete ? ' · 일부 미확인' : '') : '해외 현물 미확인';
  }
  return result;
}

function noticeMarketCaps(event, market, now) {
  const index = market?.noticeSpotIndex, caps = market?.noticeMarketCaps, identity = globalThis.BlockscopeComparisonIdentity;
  if (!index || !caps || !identity || now / 1000 - Number(market.generatedAt) > NOTICE_CAP_MAX_AGE_SECONDS
    || Number(market.generatedAt) > now / 1000 + 60) return {};
  const result = {};
  for (const symbol of event.symbols) {
    let canonical = noticeAssetIdentity(event, symbol, index);
    if (!canonical?.englishName) {
      const current = NOTICE_SPOT_EXCHANGES.flatMap(([exchange]) => index.native.get(`${exchange}:${symbol}`) || []).find(row => row.englishName);
      if (current) canonical = { ...current, symbol, koreanName: noticeKoreanName(event, symbol, current.koreanName) };
    }
    if (!canonical?.englishName) continue;
    const assetKey = identity.symbol(canonical, 'upbit');
    const candidates = [...new Set([...(caps.native.get(symbol) || []), ...(caps.asset.get(assetKey) || [])])];
    const matched = candidates.filter(row => row.observedAt > 0 && row.observedAt <= now / 1000 + 60
      && now / 1000 - row.observedAt <= NOTICE_CAP_MAX_AGE_SECONDS && row.valueKrw > 0 && Number.isFinite(row.valueKrw)
      && identity.matches(canonical, { ...row, comparisonIdentity: { ...row.comparisonIdentity, officialName: true } },
        { baseBoard: 'upbit', referenceBoard: row.exchange }));
    matched.sort((a, b) => Number(a.previous) - Number(b.previous) || b.observedAt - a.observedAt);
    if (matched.length) {
      const value = matched[0];
      result[symbol] = { ...value, text: value.display + (value.previous || now / 1000 - value.observedAt > NOTICE_CAP_INTERVAL_SECONDS ? ' (이전 확인)' : '') };
    }
  }
  return result;
}

export function exchangeNoticeText(event, market = null, { now = Date.now(), multipart = false } = {}) {
  const labels = { upbit_krw_listing: "업비트 원화 신규 상장 공지", bithumb_krw_listing: "빗썸 원화 신규 상장 공지",
    binance_usdt_listing: "바이낸스 USDT 현물 신규 상장 공지", binance_monitoring_added: "바이낸스 USDT 모니터링 지정",
    binance_monitoring_removed: "바이낸스 USDT 모니터링 해제", binance_usdt_futures_delisting: "바이낸스 USDT 선물 상장폐지 예정" };
  if (!labels[event?.kind] || !Array.isArray(event.symbols) || !event.symbols.length || event.symbols.some(symbol => !noticeSymbol(symbol))) throw new Error("notice_event_invalid");
  const quote = event.kind.startsWith("upbit") || event.kind.startsWith("bithumb") ? "KRW" : "USDT";
  const clock = at => new Date(at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false });
  const url = new URL(event.url);
  if (!['www.upbit.com', 'feed.bithumb.com', 'www.binance.com'].includes(url.hostname) || url.protocol !== "https:" || url.username || url.password) throw new Error("notice_event_invalid");
  const enriched = event.kind === 'upbit_krw_listing';
  let prepared = market;
  try { if (enriched && !market?.noticeSpotIndex) prepared = indexNoticeSpotListings(market); }
  catch { prepared = null; }
  let listings = {};
  try { if (enriched) listings = noticeSpotListings(event, prepared, now); }
  catch { /* A malformed optional catalog must not discard a verified listing notice. */ }
  let caps = {};
  try { if (enriched) caps = noticeMarketCaps(event, prepared, now); }
  catch { /* A missing optional market cap must never delay or discard the announcement. */ }
  const symbols = event.symbols.map(symbol => `${symbol}/${quote}${enriched ? ` | ${listings[symbol] || '해외 현물 미확인'} | ${caps[symbol]?.text || '시총 미확인'}` : ''}`);
  const heading = `[거래소 알림] ${labels[event.kind]}`;
  const capTimes = Object.values(caps).map(row => row.observedAt);
  const footer = [noticeClean(event.title).slice(0, 400),
    event.detail ? noticeClean(event.detail).slice(0, 700) : "", event.publishedAt ? `공지: ${clock(event.publishedAt)} (한국시간)` : "",
    `확인: ${clock(event.detectedAt)} (한국시간)`, enriched && Object.keys(listings).length ? '해외 현물: 홈페이지 자료로 1시간 주기 사전 준비 · 갱신 지연 시 이전 목록 유지' : '',
    capTimes.length ? `시총 수집 기준: ${clock(Math.min(...capTimes) * 1000)} (한국시간) · 홈페이지 자료로 5분 주기 사전 준비 · 실시간 아님` : '',
    event.kind.includes("listing") ? "상장·종료 일정과 변경사항은 공식 공지를 확인하세요." : "", url.href].filter(Boolean).join('\n');
  if (!multipart || !enriched) return [heading, symbols.join(enriched ? '\n' : ', '), footer].join('\n').slice(0, 3500);
  const limit = 3500 - heading.length - footer.length - 2, batches = []; let lines = [], length = 0;
  for (const line of symbols) {
    if (lines.length && length + line.length + 1 > limit) { batches.push(lines.join('\n')); lines = []; length = 0; }
    lines.push(line); length += line.length + 1;
  }
  if (lines.length) batches.push(lines.join('\n'));
  return batches.map(lines => [heading, lines, footer].join('\n'));
}
