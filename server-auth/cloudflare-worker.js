import { WorkerEntrypoint } from "cloudflare:workers";
import "../comparison-identity.js";
import { parseBithumbInternalSupply, parseBithumbNetworks } from "./bithumb-audit.js";
import { collectChainMonitor, readChainMonitor, publicChainMonitor, probeChainMonitorBatch } from "./chain-monitor.js";
import { buildChainAlertExposure, chainAlertStatus, deliverChainAlerts, deliverExchangeAlerts, manageChainAlerts } from "./chain-alerts.js";
import { deliverWalletNotices, walletNoticeCandidate } from './wallet-notices.js';
import { collectExchangeNotices, exchangeNoticeText, indexNoticeSpotListings, normalizeBinanceNoticeRelay, collectFastExchangeNotice, collectUpbitPoll, collectUpbitListingSource } from "./exchange-notices.js";
import { FastExchangeNotices, manageUpbitNoticeKey } from "./fast-notices.js";
import { manageNativeAlerts, handleNativeDevice, flushNativeAlerts, nativeDeliveryHealth } from "./native-alerts.js";
import { publishNativeRelease, nativeReleasePublisherAllowed, NATIVE_RELEASE_LIMIT } from "./native-updates.js";

const COINNESS_NEWS_ENDPOINT = "https://api.coinness.com/feed/v1/breaking-news";
const COOKIE_NAME = "coin_board_session";
const PARTITIONED_COOKIE_NAME = "__Host-coin_board_session_partitioned";
const SESSION_TTL_SECONDS = 24 * 60 * 60;
const SESSION_EXTENSION_MAX = 3;
const SESSION_EXTENSION_KEY_PREFIX = "session-extension:";
const REVOKED_SESSION_KEY_PREFIX = "revoked-session:";
const API_BODY_MAX_BYTES = 256 * 1024;
const BOARD_POSTS_KEY = "free-board-posts";
const BOARD_ADMIN_LOGS_KEY = "free-board-admin-logs";
const BOARD_CATEGORIES_KEY = "free-board-categories";
const COIN_ISSUES_PREFIX = "coin-issues:";
const COIN_NEWS_CRON = "*/10 * * * *";
const COIN_NEWS_LIMIT = 500;
const COIN_TELEGRAM_LIMIT = 100;
const TELEGRAM_CHANNELS = ["BChoSN", "umjuninsight", "deganlululala", "enjoymyhobby", "officialunivercityofcrypto", "JoshuaDeukKOR", "fireant_crypto", "shrimp_notice"];
// Full-text republication authorized by the site owner for these specific channels.
const TELEGRAM_REPUBLISH_CHANNELS = new Set(["BChoSN", "umjuninsight", "deganlululala", "enjoymyhobby", "officialunivercityofcrypto", "JoshuaDeukKOR", "fireant_crypto", "shrimp_notice"]);
const TELEGRAM_STATUS_KEY = COIN_ISSUES_PREFIX + "telegram-status-v1";
const TELEGRAM_BODY_REPAIR_KEY = COIN_ISSUES_PREFIX + "telegram-body-repair-v1";
const TELEGRAM_BODY_PREFIX = COIN_ISSUES_PREFIX + "telegram-body:";
const TELEGRAM_TEXT_MAX_BYTES = 80000;
const TELEGRAM_CACHE_MS = 10 * 60 * 1000;
const TELEGRAM_CATCHUP_PAGES = 2;
const TELEGRAM_RETRY_MS = 60000;
const TELEGRAM_MATCH_VERSION = 4;
const TELEGRAM_MATCH_LOOKBACK_MS = 48 * 3600000;
const TELEGRAM_MATCH_REPAIR_KEY = COIN_ISSUES_PREFIX + "telegram-match-repair-v1";
const COIN_ISSUE_INLINE_POST_BYTES = 8 * 1024;
const COIN_ISSUE_INLINE_PAGE_BYTES = 24 * 1024;
const SKY_ISSUE_BODY = `이제 비트코인 하락이 진정되었으니 좀 더 제대로 짚어보는 Sky protocol 사태

지금 Sky (구 메이커다오) 의 stUSDS 가 사실상 디페깅되었습니다.

✔️ 현재 상황

1. Sky 의 창업자가 자신이 발행한 SKY 코인을 담보로 유저들이 예치해놓은 stUSDS 풀에서 스테이블코인을 1000억원 가량 대출해감.
2. 너무 큰 스테이블코인이 유출되니 스테이블코인 예치자들은 자신의 스테이블코인 회수 불가.
3. 예치자들이 자신의 돈을 못찾아가니까 이자율이 높아지면서 추가 스테이블코인 예치를 유도하고 있지만, 창업자가 스테이블코인으 다 빼가서 사람들이 무서워서 예치 안하는 중.
4. stUSDS 예치자들은 지금 계속 손실보는 중.

❓ 근데 뭐가 문제야? 맡겨둔 담보 잘있고 최악의 경우 담보 팔아서 예치자 돈주면 되잖아?
* Sky 재단이 청산기능을 강제로 꺼놨음.

1. 청산기능이 꺼져있으니 Sky 가격이 아무리 하락해도 청산 (담보를 팔아서 원금을 갚는 상황) 은 벌어지지 않음.
2. 만약 갑자기 재단이 청산기능을 활성화 시키면 제2의 루나사태 시작.
3. 지금 stUSDS 풀에 담보로 맡겨진 Sky 코인은 총 1조원이 넘음.
4. 대출금은 2100억원 정도.
5. 근데 Sky 코인이 청산이 시작되면, 1조치 코인을 시장에 다팔아도 오더북상 300억정도밖에 안나옴.
6. 그럼 예치자는 자신의 스테이블코인 예치금액의 15%밖에 회수 못함.

❗️ 와 이거 누가 Sky 악의적으로 공격한거 아님?
거의 Sky 볼트를 공격한 수준임. 근데 이 사태를 만들어서 돈을 대출해간 사람이 "Sky의 창업자"

요약
1. Sky 대표가 자신이 찍어낸 Sky 코인을 담보로
2. 유저들 돈 2000억원을 빌려가서
3. 안갚아서 유저들 돈 다 묶인상황.
4. 진짜 끝까지 안갚으면 청산인데
5. 청산되는 순간 제2의 루나코인 -99% 예정.

🇰🇷 더 큰 문제는 영어 못하는 국내거래소 투자자

1. 지금 이 사태를 소위 말하는 "꾼" 들은 다 알고있고 이해하고 있음 그래서 Sky랑 연쇄청산 조심하는 중.
2. 근데 업비트, 빗썸에 있는 아저씨들은 영어도 할줄 모르고 그냥 상장되어있으니까 거기서 투자하는거임.
3. 루나처럼 갑자기 하락 시작하면, 영어를 할줄 아는 해외 투자자들은 "상황을 인지한 상태" 에서 리스크 테이킹을 하겠지만
4. 한국 투자자들은 그냥 떨어지는 코인 저점인줄 알고 샀다가 투자자피해 발생 가능`;

function coinIssueAsset(value) {
  const key = String(value || "");
  if (!/^[A-Z0-9]{1,40}:[a-z0-9]{1,100}$/.test(key)) return "";
  return ["SKY:sky", "SKY:skyprotocol"].includes(key) ? "SKY:skyprotocol" : key;
}

function coinIssueSummary(post) {
  const { id, createdAt, updatedAt, revision } = post;
  const title = post.source === "telegram" && /관련 게시글$/.test(post.title || "") ? telegramIssueTitle(post.body) : post.title;
  return { id, title, createdAt, updatedAt, revision, section: post.source === "coinness" ? "news" : "issues",
    ...(typeof post.body === "string" ? { bodyBytes: post.fullText && post.bodyKey && Number.isSafeInteger(post.bodyBytes)
      ? post.bodyBytes : new TextEncoder().encode(post.body).byteLength } : {}),
    author: post.source === "coinness" ? "코인니스" : post.source === "telegram" ? post.sourceName : "관리자",
    ...(["coinness", "telegram"].includes(post.source) ? { source: post.source, sourceUrl: post.sourceUrl,
      ...(post.source === "telegram" ? { sourceName: post.sourceName, fullText: post.fullText === true } : {}) } : {}) };
}

function coinNewsSymbols(entry) {
  return [...new Set([...(Array.isArray(entry?.assetSymbols) ? entry.assetSymbols : []),
    ...(Array.isArray(entry?.originCodes) ? entry.originCodes : []), entry?.quickOrderCode]
    .filter(value => typeof value === "string" && /^[A-Za-z0-9]{1,40}$/.test(value))
    .map(value => value.toUpperCase()))].slice(0, 30);
}

function coinNewsWords(text) {
  return String(text || "").normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

const COIN_NAME_PARTICLES = ["으로부터", "에서는", "으로는", "에게는", "로는", "에도", "만큼", "에서", "에게", "으로", "부터", "까지", "보다", "처럼", "은", "는", "이", "가", "을", "를", "의", "와", "과", "에", "도", "로"];
const TELEGRAM_SYMBOL_PATTERN = new RegExp(`(?<![\\p{L}\\p{N}_])(?:([$#])([A-Za-z0-9]{1,20})|([A-Z0-9]{2,20}))(?:코인|토큰)?(?:(${COIN_NAME_PARTICLES.join("|")}))?(?![\\p{L}\\p{N}_])`, "gu");

function coinNewsAsset(symbol, name) {
  const normalized = String(name || symbol).normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 100);
  return coinIssueAsset(`${String(symbol).toUpperCase()}:${normalized || String(symbol).toLowerCase()}`);
}

function coinNewsCatalog(market) {
  const names = new Map(), symbols = new Map(), targets = new Map();
  const generic = new Set(["gas", "near", "magic", "world", "open", "layer", "virtual", "stable", "risk", "trump", "status", "request", "metal", "recall",
    "가스", "월드", "오픈", "레이어", "스테이블", "리스크", "트럼프"]);
  const add = (map, name, asset) => { if (!map.has(name)) map.set(name, new Set()); map.get(name).add(asset); };
  const register = (symbol, info, canonical = null, board = "") => {
    const asset = globalThis.BlockscopeComparisonIdentity.contentAsset({ ...info, symbol }, canonical, { baseBoard: board });
    if (!asset) return;
    add(symbols, symbol.toUpperCase(), asset);
    add(targets, asset, globalThis.BlockscopeComparisonIdentity.contentTarget({ ...info, symbol }, canonical, { baseBoard: board }));
    const knownAliases = globalThis.BlockscopeComparisonIdentity.contentAliases({ ...info, symbol });
    const aliases = [info.koreanName, info.englishName, info.name,
      ...knownAliases,
      ...Object.values(info.sources || {}).map(source => source?.assetName)];
    for (const alias of aliases) {
      for (const part of String(alias || "").split(/[()（）]/)) {
        const words = coinNewsWords(part), name = words.join(" ");
        if (!name || words.length > 6 || name.length > 100 || name === symbol.toLowerCase() && !knownAliases.includes(name) || generic.has(name)) continue;
        if (/[가-힣]/.test(name) ? name.replace(/ /g, "").length < 2 : words.length === 1 && name.length < 5) continue;
        add(names, name, asset);
        if (/^[가-힣 ]+$/.test(name)) add(names, name.replace(/ /g, ""), asset);
      }
    }
  };
  for (const [symbol, info] of Object.entries(market?.coinInfo || {})) register(symbol, info);
  for (const [board, rows] of Object.entries(market?.boards || {})) {
    for (const row of Array.isArray(rows) ? rows : []) {
      const symbol = String(row.symbol || "").toUpperCase(), canonical = market.coinInfo?.[symbol];
      register(symbol, row, canonical, board);
    }
  }
  return { names, symbols, targets };
}

function coinContentTargets(assets, catalog) {
  return new Set([...assets].flatMap(asset => [...(catalog.targets?.get(asset) || [asset])]));
}

function matchCoinNews(item, catalog) {
  const assets = new Set();
  for (const symbol of coinNewsSymbols(item)) {
    const candidates = catalog.symbols.get(symbol);
    if (candidates?.size === 1) assets.add([...candidates][0]);
  }
  const words = coinNewsWords(coinMentionText(`${item.headline}\n${item.summary}`));
  for (let start = 0; start < words.length; start++) {
    for (let length = Math.min(6, words.length - start); length >= 1; length--) {
      const name = words.slice(start, start + length).join(" ");
      let candidates = catalog.names.get(name);
      if (!candidates && /[가-힣]/.test(name)) {
        candidates = catalog.names.get(name.replace(/ /g, ""));
        for (const suffix of COIN_NAME_PARTICLES) {
          if (!candidates && name.endsWith(suffix)) {
            const stem = name.slice(0, -suffix.length);
            candidates = catalog.names.get(stem) || catalog.names.get(stem.replace(/ /g, ""));
          }
          if (candidates) break;
        }
      }
      if (!candidates) continue;
      if (candidates.size === 1) assets.add([...candidates][0]);
      start += length - 1;
      break;
    }
  }
  return coinContentTargets(assets, catalog);
}

function coinMentionText(text) {
  return String(text || "").normalize("NFKC").replace(/(?:https?:\/\/|www\.|t\.me\/)\S+/giu, " ")
    .replace(/(?<![\p{L}\p{N}_])@[A-Za-z0-9_]+/gu, " ")
    .replace(/\((?:KRW|BTC|USDT|USDC|USD)(?:[ ,/]+(?:KRW|BTC|USDT|USDC|USD))*\s*마켓\)/g, " ")
    .replace(/\b([A-Z0-9]{2,20})\/(?:USDT|USDC|BTC|ETH|KRW|USD)\b/g, "$1");
}

function matchTelegramCoins(text, catalog) {
  text = coinMentionText(text);
  const assets = matchCoinNews({ headline: text, summary: "" }, catalog);
  const topics = new Set(["AI", "ZK", "NFT", "DAO", "RWA", "USD", "GAS"]);
  const generic = new Set([...topics, "ONE", "NEAR", "OPEN", "MAGIC", "WORLD", "LAYER", "VIRTUAL", "ALL", "FOR", "THE", "NOT", "NEW", "NOW", "AND", "CEO",
    "HOT", "MOVE", "STABLE", "ORDER", "SIGN", "HUMAN", "SPACE", "FLOW", "WELL", "HIGH", "MASK", "BAN", "FUN", "API", "APR", "APY", "TVL", "DEX", "CEX", "ATH", "ATL", "USA", "CPI", "FOMC"]);
  for (const match of text.matchAll(TELEGRAM_SYMBOL_PATTERN)) {
    const symbol = (match[2] || match[3]).toUpperCase();
    const tokenContext = /코인|토큰/u.test(match[0])
      || /^\s*(?:(?:코인|토큰)(?:은|는|이|가|을|를|의)?(?![가-힣])|(?:token|coin)\b)/iu.test(text.slice(match.index + match[0].length));
    if (!/[A-Z]/.test(symbol) || !tokenContext && (!match[1] && generic.has(symbol) || match[1] === "#" && topics.has(symbol))) continue;
    if (!match[1] && symbol.length < 3 && !match[4] && !tokenContext) continue;
    const candidates = catalog.symbols.get(symbol);
    if (candidates?.size === 1) assets.add([...candidates][0]);
  }
  return coinContentTargets(assets, catalog);
}

function telegramSourceUrl(channel, postId) {
  const canonical = TELEGRAM_CHANNELS.find(name => name.toLowerCase() === String(channel).toLowerCase());
  return canonical && /^[1-9]\d{0,15}$/.test(String(postId)) ? `https://t.me/${canonical}/${postId}` : "";
}

function telegramText(value) {
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return String(value || "").replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity) => {
    if (entity[0] !== "#") return entities[entity.toLowerCase()] || whole;
    const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  }).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

async function parseTelegramPreview(html, channel) {
  const posts = [];
  let current = null;
  const parser = new HTMLRewriter()
    .on(".tgme_widget_message[data-post]", { element(element) {
      const [name, id, extra] = (element.getAttribute("data-post") || "").split("/");
      const url = !extra && name?.toLowerCase() === channel.toLowerCase() && telegramSourceUrl(name, id);
      current = url ? { channel, id, sourceUrl: url, text: "", createdAt: 0 } : null;
      if (current) {
        if (posts.length >= 200) throw new Error("telegram_preview_overflow");
        posts.push(current);
      }
      element.onEndTag(() => { current = null; });
    } })
    .on(".tgme_widget_message_text", { text(chunk) { if (current) current.text += chunk.text; } })
    .on(".tgme_widget_message_text br", { element() { if (current) current.text += "\n"; } })
    .on(".tgme_widget_message_date time[datetime]", { element(element) {
      if (current) current.createdAt = Date.parse(element.getAttribute("datetime") || "") || 0;
    } });
  await parser.transform(new Response(html)).text();
  // Media-only messages still define pagination boundaries, even without an issue excerpt.
  return { messages: posts.map(post => ({ ...post, text: telegramText(post.text) })) };
}

function validateTelegramPage(page, channel, before = "") {
  const messages = page?.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > 200) throw new Error("telegram_preview_empty");
  const seen = new Set();
  for (const post of messages) {
    if (post.channel !== channel || post.sourceUrl !== telegramSourceUrl(channel, post.id)
      || typeof post.id !== "string" || !/^[1-9]\d{0,15}$/.test(post.id) || typeof post.text !== "string"
      || !Number.isSafeInteger(post.createdAt) || post.createdAt <= 0 || post.createdAt > Date.now() + 60000
      || new TextEncoder().encode(post.text).byteLength > TELEGRAM_TEXT_MAX_BYTES
      || seen.has(post.id) || (before && BigInt(post.id) >= BigInt(before))) throw new Error("telegram_preview_invalid");
    seen.add(post.id);
  }
  return [...messages].sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1);
}

function telegramExcerpt(text) {
  const shortened = text.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim().split(" ").slice(0, 18).join(" ");
  const chars = Array.from(shortened);
  return chars.slice(0, 90).join("") + (chars.length > 90 || shortened.length < text.trim().length ? "…" : "");
}

function telegramIssueTitle(text) {
  const line = String(text || "").replace(/https?:\/\/\S+/g, "").split(/\r?\n/)
    .map(value => value.trim()).find(value => /[\p{L}\p{N}]/u.test(value) && !/^@[A-Za-z0-9_]+$/.test(value)) || "본문 확인";
  const clean = line.replace(/^(?:[-*•]\s+|\d{1,2}[.)]\s+)/u, "").replace(/\s+/g, " ");
  const sentence = clean.match(/^.*?[.!?。！？](?=\s|$)/u)?.[0] || clean;
  const chars = Array.from(sentence);
  return chars.slice(0, 100).join("") + (chars.length > 100 ? "…" : "");
}

function telegramSourceParts(url) {
  const match = String(url || "").match(/^https:\/\/t\.me\/([A-Za-z0-9_]+)\/([1-9]\d{0,15})$/);
  return match && telegramSourceUrl(match[1], match[2]) === url ? { channel: match[1], id: match[2] } : null;
}
const USAGE_STATS_KEY = "usage-stats-v1";
const NEWS_STORE_KEY = "coinness-news-store-v1";
const MARKET_DATA_KEY = "market-data-v1";
const UPBIT_LISTING_BODY_CACHE_KEY = "upbit-listing-bodies-v1";
const L2_FEES_KEY = "chain-fees-v2";
const L2_FEES_CACHE_MS = 10 * 60 * 1000;
const L2_FEES_RETRY_MS = 60 * 1000;
const L2_FEES_ENDPOINT = "https://api.llama.fi/overview/fees?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true&dataType=dailyFees";
// Reviewed chain identities and DefiLlama parent.types=L2 metadata (2026-10-04).
// Explicit coverage avoids treating an unclassified sidechain or L3 as an L1.
const L1_FEE_CHAINS = {
  bitcoin: "Bitcoin", ethereum: "Ethereum", solana: "Solana", tron: "Tron", bsc: "BSC",
  avalanche: "Avalanche", sui: "Sui", aptos: "Aptos", near: "Near", ton: "TON",
  cardano: "Cardano", stellar: "Stellar", hedera: "Hedera", algorand: "Algorand",
  tezos: "Tezos", litecoin: "Litecoin", doge: "Doge", bitcoincash: "Bitcoincash",
  monero: "Monero", zcash: "Zcash", dash: "Dash", ethereumclassic: "EthereumClassic",
  icp: "ICP", filecoin: "Filecoin", arweave: "Arweave", chia: "Chia",
  injective: "Injective", akash: "Akash", cosmoshub: "CosmosHub", osmosis: "Osmosis",
  neutron: "Neutron", noble: "Noble", celestia: "Celestia", thorchain: "THORChain",
  provenance: "Provenance", seda: "Seda", sei: "Sei", shido: "Shido",
  sonic: "Sonic", fantom: "Fantom", berachain: "Berachain", monad: "Monad",
  "hyperliquid-l1": "Hyperliquid L1", kaia: "Kaia", flow: "Flow", multiversx: "MultiversX",
  zilliqa: "Zilliqa", aelf: "aelf", waves: "Waves", xdc: "XDC", flare: "Flare",
  songbird: "Songbird", iotex: "IoTeX", canto: "Canto", cronos: "Cronos",
  harmony: "Harmony", pulsechain: "PulseChain", quai: "Quai", plasma: "Plasma",
  somnia: "Somnia", tempo: "Tempo", vana: "Vana", lukso: "LUKSO", nibiru: "Nibiru",
  "babylon-genesis": "Babylon Genesis", chiliz: "Chiliz", zetachain: "ZetaChain",
};
const L2_FEE_CHAINS = {
  base: "Base", arbitrum: "Arbitrum", "op-mainnet": "OP Mainnet",
  starknet: "Starknet", "zksync-era": "ZKsync Era", scroll: "Scroll",
  linea: "Linea", mantle: "Mantle", blast: "Blast", ink: "Ink",
  unichain: "Unichain", "world-chain": "World Chain", abstract: "Abstract",
  taiko: "Taiko", "fuel-ignition": "Fuel Ignition", zora: "Zora",
  mode: "Mode", lisk: "Lisk", fraxtal: "Fraxtal", morph: "Morph",
  bob: "BOB", megaeth: "MegaETH", rise: "RISE", katana: "Katana",
  "robinhood-chain": "Robinhood Chain", celo: "Celo", movement: "Movement",
  boba: "Boba", earnm: "Earnm", hpp: "HPP", "iota-evm": "IOTA EVM",
  lightlink: "LightLink", matchain: "Matchain", redstone: "Redstone", shape: "Shape",
  soneium: "Soneium", superseed: "Superseed", swellchain: "Swellchain",
  metis: "Metis", sophon: "Sophon", "arbitrum-nova": "Arbitrum Nova",
  eclipse: "Eclipse", manta: "Manta", polynomial: "Polynomial", opbnb: "opBNB",
  "polygon-zkevm": "Polygon zkEVM", k2: "K2", reyachain: "ReyaChain",
  shimmerevm: "ShimmerEVM", "adventure-layer": "Adventure Layer", swan: "Swan",
  "sx-network": "SX Network", rollux: "Rollux", saakuru: "Saakuru", kroma: "Kroma",
  eden: "Eden", "x-layer": "X Layer", mint: "Mint",
};
const MARKET_DATA_CHUNK_PREFIX = "market-data-v1:chunk:";
const EXCHANGE_HISTORY_KEY = "exchange-history-v1";
const EXCHANGE_HISTORY_IDS = ["binance", "upbit", "bithumb", "coinbase", "robinhood", "bybit", "bitget", "gateio"];
const EXCHANGE_HISTORY_MAX_EVENTS = 3000;
const SCREEN_SETTINGS_KEY = "screen-settings-v1";
const AUDIT_ADJUSTMENT_PREFIX = "audit-adjustment-v1:";
function auditAdjustmentQuantity(value) {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > 80) return undefined;
  const text = value.trim();
  if (!/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d{1,18})?$/.test(text)) return undefined;
  const [whole, fraction = ""] = text.replaceAll(",", "").split(".");
  if (whole.length > 30) return undefined;
  const tail = fraction.replace(/0+$/, "");
  return whole + (tail ? "." + tail : "");
}
const LOGIN_ATTEMPT_KEY_PREFIX = "login-attempt:";
const EMAIL_OTP_KEY_PREFIX = "email-login-otp:";
const EMAIL_OTP_RATE_KEY_PREFIX = "email-login-rate:";
const EMAIL_OTP_CURRENT_KEY_PREFIX = "email-login-current:";
const EMAIL_OTP_GLOBAL_RATE_KEY = "email-login-global-rate";
const EMAIL_OTP_SIGNUP_GLOBAL_RATE_KEY = "email-signup-global-rate";
const MEMBER_PASSWORD_ATTEMPT_KEY_PREFIX = "member-password-attempt:";
const MEMBER_PASSWORD_RESET_KEY_PREFIX = "member-password-reset:";
const MEMBER_PASSWORD_RESET_GLOBAL_RATE_KEY = "member-password-reset-global-rate";
const MEMBER_SIGNUP_RATE_KEY_PREFIX = "member-signup-rate-v2:";
const MEMBER_SIGNUP_GLOBAL_RATE_KEY = "member-signup-global-rate-v2";
const MEMBERS_KEY = "site-members-v1";
const BOARD_PERMISSION_VERSION = 2;
const BOARD_DAILY_POST_LIMIT = 3;
const BOARD_DAILY_POST_KEY_PREFIX = "board-daily-posts:";
const MEMBER_MAX_ITEMS = 200;
const BOARD_MAX_POSTS = 200;
const BOARD_MAX_MEDIA = 10;
const BOARD_MAX_COMMENTS = 100;
const BOARD_ADMIN_LOG_LIMIT = 100;
const BOARD_CATEGORY_LIMIT = 30;
const DEFAULT_BOARD_CATEGORIES = [
  { value: "free", label: "자유게시판" },
  { value: "image", label: "이미지" },
  { value: "video", label: "영상" },
  { value: "game", label: "게임" },
  { value: "usemap", label: "스타크래프트" },
  { value: "info", label: "정보" },
];
const NEWS_STORE_MAX_ITEMS = 1000;
const NEWS_PAGE_MAX_ITEMS = 40;
const BOARD_MEDIA_KEY_PREFIX = "free-board-media:";
const BOARD_MEDIA_MAX_BYTES = 200 * 1024 * 1024;
const BOARD_MEDIA_CHUNK_BYTES = 1024 * 1024;
const BOARD_MEDIA_R2_CHUNK_BYTES = 8 * 1024 * 1024;
const BOARD_MEDIA_R2_PARALLEL_CHUNKS = 4;
const BOARD_MEDIA_R2_KEY_PREFIX = "free-board-media";
const BOARD_INLINE_MEDIA_TYPES = new Map([
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/png", [".png"]],
  ["image/gif", [".gif"]],
  ["image/webp", [".webp"]],
  ["image/avif", [".avif"]],
  ["video/mp4", [".mp4"]],
  ["video/webm", [".webm"]],
  ["video/ogg", [".ogv", ".ogg"]],
]);
const BACKUP_SCHEMA_VERSION = 1;
const BACKUP_FRAME_BYTES = 64 * 1024;
const BACKUP_UPLOAD_PART_BYTES = 5 * 1024 * 1024;
const BACKUP_DATABASE_PREFIX = "database/";
const BACKUP_MEDIA_PREFIX = "media/";
const BACKUP_LEGACY_MEDIA_PREFIX = "legacy-media/";
const BACKUP_RETENTION_DAYS = 30;
const BACKUP_MEDIA_COPY_LIMIT = 50;
const BOARD_MEDIA_UPLOAD_KEY_PREFIX = `${BOARD_MEDIA_KEY_PREFIX}upload:`;
const BOARD_MEDIA_UPLOAD_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const MARKET_DATA_MAX_BYTES = 8 * 1024 * 1024;
const MARKET_DATA_CHUNK_CHARS = 256 * 1024;
const LIVE_PRICE_FETCH_TIMEOUT_MS = 12000;
const LIVE_PRICE_UPBIT_BATCH_SIZE = 80;
const LIVE_PRICE_BITHUMB_BATCH_SIZE = 80;
const GITHUB_PAGES_MONTHLY_SOFT_LIMIT_BYTES = 100 * 1024 * 1024 * 1024;
const USAGE_BEACON_MAX_BYTES = 25 * 1024 * 1024;
const DEFAULT_NEWS_CACHE_SECONDS = 10 * 60;
const LOGIN_FAILURE_LIMIT = 10;
const LOGIN_LOCK_MS = 30 * 60 * 1000;
const EMAIL_OTP_TTL_MS = 60 * 1000;
const EMAIL_OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const EMAIL_OTP_HOURLY_LIMIT = 5;
const EMAIL_OTP_GLOBAL_HOURLY_LIMIT = 10;
const EMAIL_OTP_VERIFY_LIMIT = 5;
const MEMBER_PASSWORD_MIN_LENGTH = 8;
const MEMBER_PASSWORD_MAX_LENGTH = 20;
const MEMBER_PASSWORD_LEGACY_ITERATIONS = 210000;
const MEMBER_PASSWORD_ITERATIONS = 100000;
const MEMBER_PASSWORD_RESET_TTL_MS = 10 * 60 * 1000;
const MEMBER_SIGNUP_COOLDOWN_MS = 60 * 1000;
const MEMBER_SIGNUP_HOURLY_LIMIT = 5;
const MEMBER_SIGNUP_GLOBAL_HOURLY_LIMIT = 30;
const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
const GITHUB_OIDC_JWKS_URL = `${GITHUB_OIDC_ISSUER}/.well-known/jwks`;
const GITHUB_OIDC_REPOSITORY = "fnfnfn3232/coin";
const GITHUB_OIDC_AUDIENCE = "coin-board-auth-market-data";
const SCREEN_MARKET_BOARDS = EXCHANGE_HISTORY_IDS;
const SCREEN_NAV_ITEMS = ["market", "news", "board", "resources"];
const SCREEN_RESOURCE_ITEMS = ["futures", "ranking", "audit", "l2fees", "l1fees", "chainmonitor"];
const SCREEN_RESOURCE_LABEL_DEFAULTS = {
  futures: "선물",
  ranking: "랭킹",
  audit: "실사 보유량",
  l2fees: "L2 수수료",
  l1fees: "L1 수수료",
  chainmonitor: "체인·입출금 감시",
};
const DEFAULT_SCREEN_SETTINGS = {
  navOrder: ["market", "news", "board", "resources"],
  resourceOrder: [...SCREEN_RESOURCE_ITEMS],
  resourceLabels: { ...SCREEN_RESOURCE_LABEL_DEFAULTS },
  boardOrder: SCREEN_MARKET_BOARDS,
  statusPosition: "summary",
  visibleStats: {
    binance: true,
    upbit: true,
    bithumb: true,
    coinbase: true,
    robinhood: true,
    bybit: true,
    bitget: true,
  },
  visibleStatus: {
    auto: true,
    lastUpdated: true,
    fx: true,
    manual: true,
    manualHint: true,
  },
};

function securityHeaders() {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  };
}

function applySecurityHeaders(headers) {
  const target = headers instanceof Headers ? headers : new Headers(headers || {});
  Object.entries(securityHeaders()).forEach(([key, value]) => {
    if (!target.has(key)) target.set(key, value);
  });
  return target;
}

function isAllowedOrigin(request, env) {
  return Boolean(env.FRONTEND_ORIGIN && request.headers.get("Origin") === env.FRONTEND_ORIGIN);
}

function jsonResponse(body, status = 200, env = {}) {
  const serialized = JSON.stringify(body);
  const responseBytes = new TextEncoder().encode(serialized).byteLength;
  return new Response(serialized, {
    status,
    headers: applySecurityHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "X-Response-Bytes": String(responseBytes),
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": env.FRONTEND_ORIGIN || "",
      "Access-Control-Allow-Credentials": "true",
      "Vary": "Origin",
    }),
  });
}

function encodeContentDispositionFilename(fileName, disposition = "attachment") {
  const safeName = cleanBoardMediaFileName(fileName);
  return `${disposition}; filename*=UTF-8''${encodeURIComponent(safeName)}`;
}

function getSafeInlineBoardMediaContentType(media) {
  const contentType = normalizeBoardMediaContentType(media?.contentType);
  const extensions = BOARD_INLINE_MEDIA_TYPES.get(contentType);
  if (!extensions) return "";
  const fileName = cleanBoardMediaFileName(media?.fileName).toLowerCase();
  return extensions.some((extension) => fileName.endsWith(extension)) ? contentType : "";
}

function mediaHeaders(media, env = {}) {
  const inlineContentType = getSafeInlineBoardMediaContentType(media);
  const disposition = encodeContentDispositionFilename(
    media.fileName,
    inlineContentType ? "inline" : "attachment"
  );
  const headers = applySecurityHeaders({
    "Content-Type": inlineContentType || "application/octet-stream",
    "Content-Disposition": disposition,
    "X-Download-Options": "noopen",
    "Cache-Control": "private, no-store",
    "Access-Control-Allow-Origin": env.FRONTEND_ORIGIN || "",
    "Access-Control-Allow-Credentials": "true",
    "Vary": "Origin",
  });
  const size = Math.max(0, Math.floor(Number(media.size) || 0));
  if (size) headers.set("Content-Length", String(size));
  return headers;
}

function mediaResponse(media, status = 200, env = {}) {
  if (typeof media.readChunk === "function" && Number(media.chunkCount) > 0) {
    let index = 0;
    const stream = new ReadableStream({
      async pull(controller) {
        if (index >= media.chunkCount) {
          controller.close();
          return;
        }
        const chunk = await media.readChunk(index);
        if (!chunk) {
          controller.error(new Error("missing_media_chunk"));
          return;
        }
        controller.enqueue(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
        index += 1;
      },
    });
    return new Response(stream, { status, headers: mediaHeaders(media, env) });
  }
  return new Response(media.bytes, { status, headers: mediaHeaders(media, env) });
}

function originNotAllowedResponse(env) {
  return jsonResponse({ error: "origin_not_allowed" }, 403, env);
}

function optionsResponse(request, env) {
  if (!isAllowedOrigin(request, env)) {
    return new Response(null, {
      status: 403,
      headers: applySecurityHeaders({
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": env.FRONTEND_ORIGIN || "",
        "Access-Control-Allow-Credentials": "true",
        "Vary": "Origin",
      }),
    });
  }
  const requestedHeaders = String(request.headers.get("Access-Control-Request-Headers") || "").trim();
  return new Response(null, {
    status: 204,
    headers: applySecurityHeaders({
      "Access-Control-Allow-Origin": env.FRONTEND_ORIGIN || "",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": requestedHeaders || "Authorization, Cache-Control, Content-Type, Pragma, X-File-Name",
      "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
      "Access-Control-Max-Age": "600",
      "Vary": "Origin, Access-Control-Request-Headers",
    }),
  });
}

function textEncoder() {
  return new TextEncoder();
}

function toPositiveNumber(value) {
  const number = Number(String(value ?? "").replace(/,/g, "").trim());
  if (!Number.isFinite(number) || number <= 0) return null;
  return number;
}

async function fetchJsonWithTimeout(url, timeoutMs = LIVE_PRICE_FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: {
        "Accept": "application/json,text/plain,*/*",
        "User-Agent": "coin-board-worker/1.0",
      },
      signal: controller.signal,
      cf: { cacheTtl: 0, cacheEverything: false },
    });
    if (!response.ok) throw new Error(`fetch_failed:${response.status}`);
    return response.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

function normalizeChainFees(source, chains, now = Date.now()) {
  if (!Array.isArray(source?.protocols)) throw new Error("invalid_l2_fees_payload");
  const bySlug = new Map();
  for (const row of source.protocols) {
    if (row.protocolType !== "chain" || row.category !== "Chain" || !Object.hasOwn(chains, row.slug)) continue;
    if (bySlug.has(row.slug)) throw new Error("duplicate_l2_chain");
    bySlug.set(row.slug, row);
  }
  const metric = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  const rows = Object.entries(chains).map(([slug, name]) => {
    const row = bySlug.get(slug);
    let logo = "";
    try {
      const url = new URL(row?.logo);
      if (url.protocol === "https:" && url.hostname === "icons.llamao.fi") {
        if (url.pathname.startsWith("/chains/")) url.pathname = `/icons${url.pathname}`;
        logo = url.href;
      }
    } catch (_error) { /* Missing logos are optional. */ }
    return {
      slug, name, logo,
      total24h: metric(row?.total24h), total7d: metric(row?.total7d), total30d: metric(row?.total30d),
      change1d: typeof row?.change_1d === "number" && Number.isFinite(row.change_1d) ? row.change_1d : null,
      url: `https://defillama.com/chain/${encodeURIComponent(name)}`,
    };
  });
  if (!rows.some((row) => row.total24h !== null)) throw new Error("empty_l2_fees_payload");
  return { rows, fetchedAt: now, checkedAt: now, stale: false, sourceUrl: "https://defillama.com/fees/chains" };
}

function normalizeL2Fees(source, now = Date.now()) {
  return normalizeChainFees(source, L2_FEE_CHAINS, now);
}

function normalizeL1Fees(source, now = Date.now()) {
  return normalizeChainFees(source, L1_FEE_CHAINS, now);
}

function collectSymbols(payload, boardName, fieldName = "symbol") {
  const rows = payload?.boards?.[boardName];
  if (!Array.isArray(rows)) return [];
  return [...new Set(rows
    .map((row) => String(row?.[fieldName] || "").trim().toUpperCase())
    .filter(Boolean))];
}

function recordError(errors, key, error) {
  errors[key] = error instanceof Error ? error.message : String(error || "unknown_error");
}

async function fetchLiveFxUsdKrw() {
  const payload = await fetchJsonWithTimeout("https://api.upbit.com/v1/ticker?markets=KRW-USDT");
  if (!Array.isArray(payload) || !payload.length) return null;
  return toPositiveNumber(payload[0]?.trade_price);
}

async function fetchBinanceLivePriceMap() {
  const payload = await fetchJsonWithTimeout("https://data-api.binance.vision/api/v3/ticker/price");
  const prices = {};
  if (!Array.isArray(payload)) return prices;
  for (const item of payload) {
    const market = String(item?.symbol || "").toUpperCase();
    const price = toPositiveNumber(item?.price);
    if (!market.endsWith("USDT") || price === null) continue;
    const symbol = market.slice(0, -4);
    if (symbol) prices[symbol] = price;
  }
  return prices;
}

async function fetchUpbitLivePriceMap(symbols) {
  const prices = {};
  for (let index = 0; index < symbols.length; index += LIVE_PRICE_UPBIT_BATCH_SIZE) {
    const group = symbols.slice(index, index + LIVE_PRICE_UPBIT_BATCH_SIZE);
    if (!group.length) continue;
    const query = encodeURIComponent(group.map((symbol) => `KRW-${symbol}`).join(","));
    const payload = await fetchJsonWithTimeout(`https://api.upbit.com/v1/ticker?markets=${query}`);
    if (!Array.isArray(payload)) continue;
    for (const item of payload) {
      const market = String(item?.market || "").toUpperCase();
      const price = toPositiveNumber(item?.trade_price);
      if (!market.startsWith("KRW-") || price === null) continue;
      prices[market.replace("KRW-", "")] = price;
    }
  }
  return prices;
}

async function fetchBithumbLivePriceAndCapMaps(symbols) {
  const prices = {};
  const caps = {};
  let requestedSymbols = Array.isArray(symbols) ? symbols : [];
  if (!requestedSymbols.length) {
    try {
      const markets = await fetchJsonWithTimeout("https://api.bithumb.com/v1/market/all");
      requestedSymbols = Array.isArray(markets)
        ? markets
          .map((item) => String(item?.market || "").toUpperCase())
          .filter((market) => market.startsWith("KRW-"))
          .map((market) => market.replace("KRW-", ""))
        : [];
    } catch {
      requestedSymbols = [];
    }
  }
  const tickerRequests = [];
  for (let index = 0; index < requestedSymbols.length; index += LIVE_PRICE_BITHUMB_BATCH_SIZE) {
    const group = requestedSymbols.slice(index, index + LIVE_PRICE_BITHUMB_BATCH_SIZE);
    if (!group.length) continue;
    const query = encodeURIComponent(group.map((symbol) => `KRW-${symbol}`).join(","));
    tickerRequests.push(fetchJsonWithTimeout(`https://api.bithumb.com/v1/ticker?markets=${query}`));
  }

  const [tickerResults, capResult] = await Promise.all([
    Promise.allSettled(tickerRequests),
    fetchJsonWithTimeout("https://gw.bithumb.com/exchange/v1/trade/coinmarketcap")
      .catch(() => null),
  ]);

  for (const tickerResult of tickerResults) {
    if (tickerResult.status !== "fulfilled" || !Array.isArray(tickerResult.value)) continue;
    for (const item of tickerResult.value) {
      const market = String(item?.market || "").toUpperCase();
      const price = toPositiveNumber(item?.trade_price)
        ?? toPositiveNumber(item?.prev_closing_price);
      if (!market.startsWith("KRW-") || price === null) continue;
      prices[market.replace("KRW-", "")] = price;
    }
  }

  if (capResult && typeof capResult === "object") {
    const capData = capResult.data;
    if (capData && typeof capData === "object") {
      for (const [coinType, capValue] of Object.entries(capData)) {
        const cap = toPositiveNumber(capValue);
        const key = String(coinType || "").toUpperCase();
        if (!key || cap === null) continue;
        caps[key] = cap;
      }
    }
  }

  return { prices, caps };
}

async function fetchCoinbaseLivePriceMap() {
  const payload = await fetchJsonWithTimeout("https://api.exchange.coinbase.com/products/stats");
  const prices = {};
  if (!payload || typeof payload !== "object") return prices;
  for (const [productId, stats] of Object.entries(payload)) {
    const productIdText = String(productId || "").toUpperCase();
    const price = toPositiveNumber(stats?.stats_24hour?.last);
    if (!productIdText.endsWith("-USD") || price === null) continue;
    const symbol = productIdText.replace(/-USD$/, "");
    if (symbol) prices[symbol] = price;
  }
  return prices;
}

async function fetchLivePricePayload(marketPayload) {
  const errors = {};
  const upbitSymbols = collectSymbols(marketPayload, "upbit");
  const bithumbSymbols = collectSymbols(marketPayload, "bithumb");
  const [fxResult, binanceResult, upbitResult, bithumbResult, coinbaseResult] = await Promise.allSettled([
    fetchLiveFxUsdKrw(),
    fetchBinanceLivePriceMap(),
    fetchUpbitLivePriceMap(upbitSymbols),
    fetchBithumbLivePriceAndCapMaps(bithumbSymbols),
    fetchCoinbaseLivePriceMap(),
  ]);

  const prices = { binance: {}, upbit: {}, bithumb: {}, coinbase: {} };
  const caps = { bithumb: {} };
  let fxUsdKrw = null;

  if (fxResult.status === "fulfilled") fxUsdKrw = fxResult.value;
  else recordError(errors, "fx", fxResult.reason);
  if (binanceResult.status === "fulfilled") prices.binance = binanceResult.value || {};
  else recordError(errors, "binance", binanceResult.reason);
  if (upbitResult.status === "fulfilled") prices.upbit = upbitResult.value || {};
  else recordError(errors, "upbit", upbitResult.reason);
  if (bithumbResult.status === "fulfilled") {
    prices.bithumb = bithumbResult.value?.prices || {};
    caps.bithumb = bithumbResult.value?.caps || {};
  } else {
    recordError(errors, "bithumb", bithumbResult.reason);
  }
  if (coinbaseResult.status === "fulfilled") prices.coinbase = coinbaseResult.value || {};
  else recordError(errors, "coinbase", coinbaseResult.reason);

  return {
    fetchedAt: Math.floor(Date.now() / 1000),
    fxUsdKrw,
    prices,
    caps,
    errors,
  };
}

const ADDITIONAL_SPOT_SOURCES = {
  gateio: { url: "https://api.gateio.ws/api/v4/spot/tickers", catalog: "gateio" },
  bybit: { url: "https://api.bybit.com/v5/market/tickers?category=spot", catalog: "bybit-spot" },
  bitget: { url: "https://api.bitget.com/api/v2/spot/market/tickers", catalog: "bitget" },
  okx: { url: "https://www.okx.com/api/v5/market/tickers?instType=SPOT", catalog: "okx" },
};

const COINBASE_FUTURES_API = "https://drb.coinbase.com/api/v2/public/";
function normalizeCoinbaseFutureInstruments(payload) {
  if (payload?.error || !Array.isArray(payload?.result)) throw new Error("invalid_coinbase_futures_catalog");
  const rows = payload.result.filter(item => item.kind === "future" && item.is_active === true && item.state === "open"
    && item.underlying_type === "crypto" && item.settlement_period === "perpetual" && item.instrument_type === "linear"
    && item.quote_currency === "USDC" && item.settlement_currency === "USDC" && /^[A-Z0-9]{1,40}$/.test(item.base_currency)
    && item.instrument_name === `${item.base_currency}_USDC-PERPETUAL`)
    .map(item => ({ contractId: item.instrument_name, rawUnderlyingSymbol: item.base_currency,
      underlyingAssetId: String(item.base_currency_uuid || ""), contractSize: item.contract_size }));
  if (!rows.length || new Set(rows.map(row => row.contractId)).size !== rows.length) throw new Error("empty_coinbase_futures_catalog");
  return rows;
}

const COMPARISON_FX_KEY = "price-difference-fx-v2";
const COMPARISON_FX_URL = "https://currency-converter.live/api/v1/convert?from=USD&to=KRW&amount=1";
const COMPARISON_FX_NAVER_URL = "https://api.stock.naver.com/marketindex/exchange/FX_USDKRW";
const COMPARISON_FX_YAHOO_URL = "https://query1.finance.yahoo.com/v8/finance/chart/KRW=X?interval=1m&range=1d";
const COMPARISON_FX_WARM_CRON = "* * * * *";

function comparisonFxUsable(value, now = Date.now()) {
  const age = now - Number(value?.asOf);
  if (value?.frequency !== "intraday" || !["currency-converter.live", "naver_hana", "yahoo_finance"].includes(value.source) || !Number.isFinite(value.rate) || value.rate < 100 || value.rate > 10000
    || !Number.isFinite(value.asOf) || age < -5000) return false;
  if (age <= 300000) return true;
  const statusAge = now - Number(value.verifiedAt ?? value.checkedAt);
  if (value.marketStatus !== "closed" || !Number.isFinite(statusAge) || statusAge < -5000 || statusAge > 300000) return false;
  if (value.source === "naver_hana") return age <= 72 * 3600000;
  const day = new Date(now).getUTCDay();
  return (day === 0 || day === 6) && age <= 72 * 3600000;
}

function normalizeComparisonFx(source, now = Date.now()) {
  const row = source?.data;
  const asOf = Number(row?.quote?.ts);
  const sourceDate = Date.parse(row?.quote?.as_of || "");
  const day = new Date(now).getUTCDay();
  const weekend = day === 0 || day === 6;
  const payload = { rate: row?.rate, asOf, date: Number.isFinite(asOf) ? new Date(asOf).toISOString().slice(0, 10) : "",
    checkedAt: now, verifiedAt: now, source: "currency-converter.live", frequency: "intraday", stale: false,
    marketStatus: now - asOf > 300000 && weekend ? "closed" : "open" };
  if (source?.success !== true || source.source !== "currency-converter.live" || row?.from !== "USD" || row?.to !== "KRW"
    || row?.quote?.legacy === true || !Number.isFinite(sourceDate) || Math.abs(sourceDate - asOf) > 1000
    || !["live", "delayed", "stale", "closed", "market_closed"].includes(row?.quote?.status)
    || (!weekend && row?.quote?.status !== "live") || !comparisonFxUsable(payload, now)) throw new Error("invalid_comparison_fx");
  return payload;
}

function normalizeNaverComparisonFx(source, now = Date.now()) {
  const row = source?.exchangeInfo;
  const rate = typeof row?.closePrice === "string" && /^\d[\d,]*(?:\.\d+)?$/.test(row.closePrice)
    ? Number(row.closePrice.replace(/,/g, "")) : NaN;
  const asOf = typeof row?.localTradedAt === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(row.localTradedAt)
    ? Date.parse(row.localTradedAt) : NaN;
  const payload = { rate, asOf, checkedAt: now, verifiedAt: now, source: "naver_hana", basis: "bank_notice", frequency: "intraday",
    provider: "하나은행", stale: false, marketStatus: ["CLOSE", "CLOSED"].includes(row?.marketStatus) ? "closed" : "open" };
  if (row?.reutersCode !== "FX_USDKRW" || row.symbolCode !== "USD" || row.unit !== "KRW" || row.stockExchangeType?.code !== "HANA"
    || row.priceDataType !== "NOTICE_ROUND" || !["OPEN", "CLOSE", "CLOSED"].includes(row.marketStatus)
    || !comparisonFxUsable(payload, now)) throw new Error("invalid_naver_comparison_fx");
  return payload;
}

function normalizeYahooComparisonFx(source, now = Date.now()) {
  const row = source?.chart?.result?.[0]?.meta;
  const asOf = typeof row?.regularMarketTime === "number" ? row.regularMarketTime * 1000 : NaN;
  const day = new Date(now).getUTCDay();
  const payload = { rate: row?.regularMarketPrice, asOf, checkedAt: now, verifiedAt: now, source: "yahoo_finance", frequency: "intraday",
    stale: false, marketStatus: now - asOf > 300000 && (day === 0 || day === 6) ? "closed" : "open" };
  if (source?.chart?.error || row?.symbol !== "KRW=X" || row.currency !== "KRW" || row.instrumentType !== "CURRENCY"
    || ![row.longName, row.shortName].includes("USD/KRW") || !comparisonFxUsable(payload, now)) throw new Error("invalid_yahoo_comparison_fx");
  return payload;
}

function normalizeAdditionalSpotQuotes(exchange, source) {
  let rows;
  if (exchange === "gateio" && Array.isArray(source)) rows = source;
  if (exchange === "bybit" && source?.retCode === 0 && source.result?.category === "spot") rows = source.result.list;
  if (exchange === "bitget" && source?.code === "00000") rows = source.data;
  if (exchange === "okx" && source?.code === "0") rows = source.data;
  if (!Array.isArray(rows)) throw new Error("invalid_spot_quote_source");
  const prices = {};
  for (const row of rows) {
    if (exchange === "okx" && row.instType !== "SPOT") continue;
    const pair = String(row.currency_pair || row.symbol || row.instId || "").toUpperCase();
    const pattern = exchange === "gateio" ? /^([A-Z0-9]{1,40})_USDT$/ : exchange === "okx" ? /^([A-Z0-9]{1,40})-USDT$/ : /^([A-Z0-9]{1,40})USDT$/;
    const match = pair.match(pattern);
    const price = toPositiveNumber(row.lastPrice ?? row.lastPr ?? row.last);
    if (match && price !== null) prices[match[1]] = price;
  }
  return prices;
}

function normalizeComparisonCatalog(source) {
  if (!Array.isArray(source)) throw new Error("invalid_spot_catalog");
  const assets = {};
  const ambiguous = new Set();
  for (const row of source) {
    if (row.category !== "Spot" || row.outlier === true || row.quote_currency_id !== "usdt-tether") continue;
    const match = String(row.pair || "").match(/^([A-Z0-9]{1,40})\/USDT$/);
    const name = String(row.base_currency_name || "").trim();
    const id = String(row.base_currency_id || "");
    if (!match || !name || name.length > 120 || !/^[a-z0-9-]{1,120}$/.test(id)) continue;
    const symbol = match[1];
    if (assets[symbol] && assets[symbol][1] !== id) ambiguous.add(symbol);
    assets[symbol] = [name, id];
  }
  for (const symbol of ambiguous) delete assets[symbol];
  if (!Object.keys(assets).length) throw new Error("empty_spot_catalog");
  return assets;
}

function normalizeGateComparisonCatalog(source, prices, contractSymbols = new Set()) {
  if (!Array.isArray(source)) throw new Error("invalid_gate_catalog");
  const assets = {};
  const ambiguous = new Set();
  for (const row of source) {
    const symbol = String(row.currency || "");
    const name = String(row.name || "").trim();
    if (row.delisted === true || !toPositiveNumber(prices?.[symbol]) || !/^[A-Z0-9]{1,40}$/.test(symbol) || !name || name.length > 120) continue;
    if (assets[symbol] && assets[symbol][0] !== name) ambiguous.add(symbol);
    assets[symbol] = [name, `gate-${symbol.toLowerCase()}`];
    if (symbol === "BEAMX" || contractSymbols.has(symbol)) {
      const contracts = (row.chains || []).filter(item => item.name && item.addr)
        .slice(0, 3).map(item => [String(item.name).slice(0, 24), String(item.addr).slice(0, 160)]);
      if (contracts.length) assets[symbol].push(contracts);
    }
  }
  for (const symbol of ambiguous) delete assets[symbol];
  if (!Object.keys(assets).length) throw new Error("empty_gate_catalog");
  return assets;
}

function normalizeUniqueCoinCatalog(source, prices, exchange, candidateSymbols = null) {
  if (!Array.isArray(source)) throw new Error("invalid_coin_catalog");
  const assets = {};
  const ambiguous = new Set();
  for (const row of source) {
    const symbol = String(row.symbol || "").toUpperCase();
    const name = String(row.name || "").trim();
    if (row.is_active !== true || !(candidateSymbols ? candidateSymbols.has(symbol) : toPositiveNumber(prices?.[symbol])) || !/^[A-Z0-9]{1,40}$/.test(symbol)
      || !name || name.length > 120 || !/^[a-z0-9-]{1,120}$/.test(row.id || "")) continue;
    if (assets[symbol] && assets[symbol][1] !== row.id) ambiguous.add(symbol);
    assets[symbol] = [name, row.id];
  }
  for (const symbol of ambiguous) delete assets[symbol];
  // New listings may precede aggregators. This exception is exchange-specific,
  // and still requires a current USDT spot quote, never a perpetual instrument.
  // https://www.okx.com/help/okx-to-list-xdp-usdt-doppler-finance-for-spot-trading
  if (exchange === "okx" && toPositiveNumber(prices?.XDP)) assets.XDP = ["Doppler Finance", "okx-doppler-finance"];
  if (!Object.keys(assets).length) throw new Error("empty_coin_catalog");
  return assets;
}

function normalizeCoinbaseComparisonCatalog(source, prices) {
  if (!Array.isArray(source)) throw new Error("invalid_coinbase_catalog");
  const assets = {};
  for (const row of source) {
    const symbol = String(row.id || "");
    const name = String(row.name || "").trim();
    if (!/^[A-Z0-9]{1,40}$/.test(symbol) || !name || name.length > 120 || !toPositiveNumber(prices[symbol])) continue;
    assets[symbol] = [name, `coinbase-${symbol.toLowerCase()}`];
  }
  if (!Object.keys(assets).length) throw new Error("empty_coinbase_catalog");
  return assets;
}

async function fetchComparisonQuoteMap(exchange) {
  if (Object.hasOwn(ADDITIONAL_SPOT_SOURCES, exchange)) {
    return normalizeAdditionalSpotQuotes(exchange, await fetchJsonWithTimeout(ADDITIONAL_SPOT_SOURCES[exchange].url, 8000));
  }
  if (exchange === "binance") return fetchBinanceLivePriceMap();
  if (exchange === "coinbase") return fetchCoinbaseLivePriceMap();
  const prices = {};
  if (exchange === "upbit") {
    const rows = await fetchJsonWithTimeout("https://api.upbit.com/v1/ticker/all?quote_currencies=KRW", 8000);
    if (!Array.isArray(rows)) throw new Error("invalid_upbit_quotes");
    for (const row of rows) {
      const price = toPositiveNumber(row.trade_price);
      if (String(row.market || "").startsWith("KRW-") && price !== null) prices[row.market.slice(4)] = price;
    }
  } else if (exchange === "bithumb") {
    const source = await fetchJsonWithTimeout("https://api.bithumb.com/public/ticker/ALL_KRW", 8000);
    if (source?.status !== "0000" || !source.data) throw new Error("invalid_bithumb_quotes");
    for (const [symbol, row] of Object.entries(source.data)) {
      const price = toPositiveNumber(row?.closing_price);
      if (/^[A-Z0-9]+$/.test(symbol) && price !== null) prices[symbol] = price;
    }
  }
  return prices;
}

function bytesToHex(bytes) {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder().encode(String(value || "")));
  return bytesToHex(digest);
}

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, textEncoder().encode(value));
  return bytesToHex(signature);
}

function timingSafeEqual(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

function getMemberPasswordError(password) {
  const value = String(password || "");
  const characters = Array.from(value);
  const length = characters.length;
  if (length < MEMBER_PASSWORD_MIN_LENGTH || length > MEMBER_PASSWORD_MAX_LENGTH) {
    return "invalid_member_password_length";
  }
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    return "weak_member_password";
  }
  let previousCharacter = "";
  let consecutiveCount = 0;
  for (const character of characters) {
    if (character === previousCharacter) {
      consecutiveCount += 1;
    } else {
      previousCharacter = character;
      consecutiveCount = 1;
    }
    if (consecutiveCount > 4) return "member_password_repetition";
  }
  if (textEncoder().encode(value).byteLength > 256) return "invalid_member_password_length";
  return "";
}

async function deriveMemberPasswordHash(password, saltHex, iterations = MEMBER_PASSWORD_ITERATIONS) {
  const passwordKey = await crypto.subtle.importKey(
    "raw",
    textEncoder().encode(String(password || "")),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const salt = new Uint8Array(String(saltHex || "").match(/.{2}/g)?.map((part) => parseInt(part, 16)) || []);
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    hash: "SHA-256",
    salt,
    iterations: Math.max(100000, Math.floor(Number(iterations) || MEMBER_PASSWORD_ITERATIONS)),
  }, passwordKey, 256);
  return bytesToHex(bits);
}

async function createMemberPasswordCredentials(password, { validate = true } = {}) {
  if (validate) {
    const error = getMemberPasswordError(password);
    if (error) throw new Error(error);
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const passwordSalt = bytesToHex(salt);
  return {
    passwordSalt,
    passwordHash: await deriveMemberPasswordHash(password, passwordSalt, MEMBER_PASSWORD_ITERATIONS),
    passwordIterations: MEMBER_PASSWORD_ITERATIONS,
  };
}

async function verifyMemberPassword(password, member) {
  if (!member?.passwordSalt || !member?.passwordHash) return false;
  const actual = await deriveMemberPasswordHash(password, member.passwordSalt, member.passwordIterations);
  return timingSafeEqual(actual, member.passwordHash);
}

function getCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  const cookies = header.split(";").map((item) => item.trim());
  for (const cookie of cookies) {
    const [key, ...rest] = cookie.split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

function getBearerToken(request) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function getClientIp(request) {
  const directIp = request.headers.get("CF-Connecting-IP") || "";
  if (directIp) return directIp.trim();
  const forwardedFor = request.headers.get("X-Forwarded-For") || "";
  const firstForwarded = forwardedFor.split(",")[0]?.trim();
  return firstForwarded || "unknown";
}

function getForwardedLoginClientIp(request) {
  return (request.headers.get("X-Login-Client-IP") || getClientIp(request)).trim() || "unknown";
}

function normalizeEmailAddress(value) {
  return String(value || "").trim().toLowerCase();
}

function getEmailLoginDestinations(env) {
  return [...new Set([
    normalizeEmailAddress(env?.OTP_EMAIL_TO),
    normalizeEmailAddress(env?.OTP_EMAIL_TO_2),
  ].filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))];
}

function getAllowedEmailLoginDestination(value, env) {
  const email = normalizeEmailAddress(value);
  return getEmailLoginDestinations(env).includes(email) ? email : "";
}

function getEmailLoginApiKey(recipient, env) {
  const secondDestination = normalizeEmailAddress(env?.OTP_EMAIL_TO_2);
  const secondApiKey = String(env?.RESEND_API_KEY_2 || "").trim();
  if (secondApiKey && recipient === secondDestination) return secondApiKey;
  return String(env?.RESEND_API_KEY || "").trim();
}

function isEmailLoginConfigured(env) {
  return Boolean(String(env?.RESEND_API_KEY || "").trim() && getEmailLoginDestinations(env).length);
}

function isMemberEmailDeliveryConfigured(env) {
  const sender = String(env?.OTP_EMAIL_FROM || "").trim().toLowerCase();
  return isEmailLoginConfigured(env)
    && Boolean(sender)
    && !sender.includes("onboarding@resend.dev");
}

function isMemberRegistrationEnabled(env) {
  return String(env?.MEMBER_REGISTRATION_ENABLED || "true") !== "false";
}

function maskEmailAddress(value) {
  const email = String(value || "").trim();
  const at = email.indexOf("@");
  if (at <= 0) return "";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const visible = local.slice(0, Math.min(3, local.length));
  return `${visible}${"*".repeat(Math.max(3, local.length - visible.length))}@${domain}`;
}

function generateEmailOtpCode() {
  const limit = Math.floor(0x100000000 / 1000000) * 1000000;
  const values = new Uint32Array(1);
  do {
    crypto.getRandomValues(values);
  } while (values[0] >= limit);
  return String(values[0] % 1000000).padStart(6, "0");
}

async function getEmailOtpHash(requestId, code, env) {
  return hmacHex(env.SESSION_SECRET, `${requestId}.${code}`);
}

async function getEmailOtpCurrentKey(recipient, purpose = "login") {
  return `${EMAIL_OTP_CURRENT_KEY_PREFIX}${purpose}:${await sha256Hex(recipient)}`;
}

async function clearCurrentEmailOtp(storage, record, requestId) {
  const currentKey = String(record?.currentKey || "");
  if (!currentKey) return;
  const currentRequestId = String(await storage.get(currentKey) || "");
  if (currentRequestId === requestId) {
    await storage.delete(currentKey);
  }
}

async function sendEmailOtp(code, requestId, recipient, env) {
  if (!isEmailLoginConfigured(env)) {
    throw new Error("email_login_not_configured");
  }
  const apiKey = getEmailLoginApiKey(recipient, env);
  if (!apiKey) throw new Error("email_login_not_configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `coin-login-${requestId}`,
    },
    body: JSON.stringify({
      from: String(env.OTP_EMAIL_FROM || "코마캡 <onboarding@resend.dev>").trim(),
      to: [recipient],
      subject: "코마캡 로그인 인증번호",
      text: `코마캡 로그인 인증번호는 ${code}입니다.\n\n이 번호는 1분 동안만 사용할 수 있으며 한 번 사용하면 폐기됩니다.`,
    }),
  });
  if (!response.ok) {
    const message = (await response.text()).slice(0, 500);
    console.error("email_otp_send_failed", response.status, message);
    throw new Error("email_send_failed");
  }
}

async function sendMemberEmail({ recipient, subject, text, idempotencyKey }, env) {
  if (!isEmailLoginConfigured(env)) throw new Error("email_login_not_configured");
  const apiKey = getEmailLoginApiKey(recipient, env);
  if (!apiKey) throw new Error("email_login_not_configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      from: String(env.OTP_EMAIL_FROM || "ComaCap <onboarding@resend.dev>").trim(),
      to: [recipient],
      subject,
      text,
    }),
  });
  if (!response.ok) {
    const message = (await response.text()).slice(0, 500);
    console.error("member_email_send_failed", response.status, message);
    throw new Error("email_send_failed");
  }
}

async function sendSignupEmailOtp(code, requestId, recipient, env) {
  return sendMemberEmail({
    recipient,
    subject: "ComaCap signup verification code",
    text: `Your ComaCap signup verification code is ${code}.\n\nThis code expires in 1 minute. Do not share it with anyone.`,
    idempotencyKey: `coin-signup-${requestId}`,
  }, env);
}

async function sendPasswordResetOtp(code, requestId, recipient, env) {
  return sendMemberEmail({
    recipient,
    subject: "ComaCap password reset code",
    text: `Your ComaCap password reset code is ${code}.\n\nThis code expires in 10 minutes. If you did not request it, you can ignore this email.`,
    idempotencyKey: `coin-password-reset-${requestId}`,
  }, env);
}

function normalizeMemberStatus(value) {
  return ["pending", "active", "rejected", "revoked"].includes(value) ? value : "pending";
}

function normalizeMemberRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").trim();
  const email = normalizeEmailAddress(raw.email);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const status = normalizeMemberStatus(raw.status);
  const permissionsMigrated = raw.boardPermissionVersion === BOARD_PERMISSION_VERSION;
  // Existing approved memberships start read-only; writing requires a new, separate admin approval.
  const boardReadApproved = permissionsMigrated ? raw.boardReadApproved === true : status === "active";
  const boardWriteApproved = permissionsMigrated && boardReadApproved && raw.boardWriteApproved === true;
  return {
    id,
    email,
    emailHash: String(raw.emailHash || ""),
    passwordSalt: String(raw.passwordSalt || ""),
    passwordHash: String(raw.passwordHash || ""),
    passwordIterations: Math.max(100000, Math.floor(Number(raw.passwordIterations) || MEMBER_PASSWORD_LEGACY_ITERATIONS)),
    authVersion: Math.max(1, Math.floor(Number(raw.authVersion) || 1)),
    status,
    boardPermissionVersion: BOARD_PERMISSION_VERSION,
    boardReadApproved,
    boardWriteApproved,
    boardWriteApprovedAt: boardWriteApproved ? Math.max(0, Math.floor(Number(raw.boardWriteApprovedAt) || 0)) : 0,
    requestedAt: Math.max(0, Math.floor(Number(raw.requestedAt) || 0)),
    emailVerifiedAt: Math.max(0, Math.floor(Number(raw.emailVerifiedAt) || 0)),
    approvedAt: Math.max(0, Math.floor(Number(raw.approvedAt) || 0)),
    rejectedAt: Math.max(0, Math.floor(Number(raw.rejectedAt) || 0)),
    revokedAt: Math.max(0, Math.floor(Number(raw.revokedAt) || 0)),
    updatedAt: Math.max(0, Math.floor(Number(raw.updatedAt) || 0)),
    lastLoginAt: Math.max(0, Math.floor(Number(raw.lastLoginAt) || 0)),
  };
}

function publicAdminMember(raw) {
  const member = normalizeMemberRecord(raw);
  if (!member) return null;
  const {
    emailHash: _emailHash,
    passwordSalt: _passwordSalt,
    passwordHash: _passwordHash,
    passwordIterations: _passwordIterations,
    authVersion: _authVersion,
    ...safe
  } = member;
  return { ...safe, passwordConfigured: Boolean(member.passwordSalt && member.passwordHash) };
}

function normalizeLoginAttemptRecord(raw) {
  return {
    failures: Math.max(0, Math.floor(Number(raw?.failures) || 0)),
    lockedUntil: Math.max(0, Math.floor(Number(raw?.lockedUntil) || 0)),
    updatedAt: Math.max(0, Math.floor(Number(raw?.updatedAt) || 0)),
  };
}

async function getLoginAttemptKey(clientIp) {
  return `${LOGIN_ATTEMPT_KEY_PREFIX}${await sha256Hex(clientIp || "unknown")}`;
}

function loginLockedResponse(record, env) {
  const retryAfterSeconds = Math.max(1, Math.ceil((record.lockedUntil - Date.now()) / 1000));
  const headers = new Headers(jsonResponse({
    error: "too_many_login_attempts",
    retryAfterSeconds,
    lockedUntil: record.lockedUntil,
  }, 429, env).headers);
  headers.set("Retry-After", String(retryAfterSeconds));
  return new Response(JSON.stringify({
    error: "too_many_login_attempts",
    retryAfterSeconds,
    lockedUntil: record.lockedUntil,
  }), { status: 429, headers });
}

async function createSessionToken(env, claims = {}, expiresAt = 0) {
  const requestedExp = Math.floor(Number(expiresAt) / 1000);
  const exp = requestedExp > Math.floor(Date.now() / 1000)
    ? requestedExp
    : Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const nonce = claims.nonce || crypto.randomUUID();
  const role = claims.role === "member" ? "member" : "admin";
  const subject = role === "member" && /^[0-9a-f-]{36}$/i.test(String(claims.subject || ""))
    ? String(claims.subject)
    : "owner";
  const authVersion = role === "member" ? Math.max(1, Math.floor(Number(claims.authVersion) || 1)) : 0;
  const payload = `v3.${exp}.${nonce}.${role}.${subject}.${authVersion}`;
  const signature = await hmacHex(env.SESSION_SECRET, payload);
  return `${payload}.${signature}`;
}

function sessionCookie(token, maxAgeSeconds = SESSION_TTL_SECONDS) {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${Math.max(1, Math.floor(Number(maxAgeSeconds) || 1))}`;
}

function partitionedSessionCookie(token, maxAgeSeconds = SESSION_TTL_SECONDS) {
  return `${PARTITIONED_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=${Math.max(1, Math.floor(Number(maxAgeSeconds) || 1))}`;
}

function appendSessionCookies(headers, token, maxAgeSeconds = SESSION_TTL_SECONDS) {
  headers.append("Set-Cookie", sessionCookie(token, maxAgeSeconds));
  headers.append("Set-Cookie", partitionedSessionCookie(token, maxAgeSeconds));
}

function appendClearedSessionCookies(headers) {
  headers.append("Set-Cookie", `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0`);
  headers.append("Set-Cookie", `${PARTITIONED_COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=0`);
}

function sessionPayload(token, claims = null, extensionCount = 0) {
  const parts = String(token || "").split(".");
  const expiresAt = Number(["v2", "v3"].includes(parts[0]) ? parts[1] : parts[0]) * 1000;
  const usedExtensions = Math.min(SESSION_EXTENSION_MAX, Math.max(0, Math.floor(Number(extensionCount) || 0)));
  return {
    ok: true,
    token,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : 0,
    role: claims?.role === "member" ? "member" : "admin",
    subject: claims?.role === "member" ? String(claims.subject || "") : "owner",
    boardReadApproved: claims?.role !== "member" || claims?.boardReadApproved === true,
    boardWriteApproved: claims?.role !== "member" || claims?.boardWriteApproved === true,
    extensionCount: usedExtensions,
    extensionsRemaining: SESSION_EXTENSION_MAX - usedExtensions,
  };
}

async function getSessionClaims(token, env) {
  const parts = String(token || "").split(".");
  if (parts.length === 3) {
    const [expText, nonce, signature] = parts;
    const exp = Number(expText);
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
    const expected = await hmacHex(env.SESSION_SECRET, `${expText}.${nonce}`);
    return timingSafeEqual(signature, expected)
      ? { role: "admin", subject: "legacy", nonce, expiresAt: exp * 1000, token }
      : null;
  }
  if (parts.length === 6 && parts[0] === "v2") {
    const [version, expText, nonce, role, subject, signature] = parts;
    const exp = Number(expText);
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
    if (!["admin", "member"].includes(role)) return null;
    if (role === "member" && !/^[0-9a-f-]{36}$/i.test(subject)) return null;
    const expected = await hmacHex(env.SESSION_SECRET, `${version}.${expText}.${nonce}.${role}.${subject}`);
    return timingSafeEqual(signature, expected)
      ? { role, subject, nonce, authVersion: role === "member" ? 1 : 0, expiresAt: exp * 1000, token }
      : null;
  }
  if (parts.length !== 7 || parts[0] !== "v3") return null;
  const [version, expText, nonce, role, subject, authVersionText, signature] = parts;
  const exp = Number(expText);
  const authVersion = Math.max(0, Math.floor(Number(authVersionText) || 0));
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  if (!["admin", "member"].includes(role)) return null;
  if (role === "member" && !/^[0-9a-f-]{36}$/i.test(subject)) return null;
  if (role === "member" && authVersion < 1) return null;
  const expected = await hmacHex(env.SESSION_SECRET, `${version}.${expText}.${nonce}.${role}.${subject}.${authVersion}`);
  return timingSafeEqual(signature, expected)
    ? { role, subject, nonce, authVersion, expiresAt: exp * 1000, token }
    : null;
}

async function isValidSessionToken(token, env) {
  return Boolean(await getSessionClaims(token, env));
}

async function getRequestSessionClaims(request, env) {
  // Explicit tokens must not inherit another account's cookie permissions.
  if (request.headers.has("Authorization")) return getSessionClaims(getBearerToken(request), env);
  const cookieTokens = [
    getCookie(request, COOKIE_NAME),
    getCookie(request, PARTITIONED_COOKIE_NAME),
  ].filter(Boolean);
  const bearerToken = getBearerToken(request);
  const tokens = [...cookieTokens];
  if (bearerToken && !tokens.includes(bearerToken)) tokens.push(bearerToken);
  for (const token of tokens) {
    const claims = await getSessionClaims(token, env);
    if (claims) return claims;
  }
  return null;
}

async function isAuthenticated(request, env) {
  return Boolean(await getRequestSessionClaims(request, env));
}

function cleanNewsText(value) {
  return String(value || "")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\/\s*p\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function makePreview(value, maxChars = 300) {
  const text = cleanNewsText(value).replace(/\s+/g, " ").trim();
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 3).trimEnd()}...`;
}

function cleanBoardText(value, maxChars) {
  return String(value || "")
    .replace(/\0/g, "")
    .trim()
    .slice(0, maxChars);
}

function normalizeScreenSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const rawNavOrder = Array.isArray(source.navOrder) ? source.navOrder : DEFAULT_SCREEN_SETTINGS.navOrder;
  const migratedNavOrder = rawNavOrder.map((item) =>
    ["ranking", "futures", "audit"].includes(item) ? "resources" : item
  );
  const navOrder = migratedNavOrder.filter(
    (item, index, values) => SCREEN_NAV_ITEMS.includes(item) && values.indexOf(item) === index
  );
  SCREEN_NAV_ITEMS.forEach((item) => {
    if (!navOrder.includes(item)) navOrder.push(item);
  });

  const rawResourceOrder = Array.isArray(source.resourceOrder)
    ? source.resourceOrder
    : DEFAULT_SCREEN_SETTINGS.resourceOrder;
  const resourceOrder = rawResourceOrder.filter(
    (item, index, values) => SCREEN_RESOURCE_ITEMS.includes(item) && values.indexOf(item) === index
  );
  SCREEN_RESOURCE_ITEMS.forEach((item) => {
    if (!resourceOrder.includes(item)) resourceOrder.push(item);
  });

  const resourceLabels = {};
  SCREEN_RESOURCE_ITEMS.forEach((item) => {
    resourceLabels[item] = cleanBoardText(source.resourceLabels?.[item], 20)
      || SCREEN_RESOURCE_LABEL_DEFAULTS[item];
  });

  const rawOrder = Array.isArray(source.boardOrder) ? source.boardOrder : DEFAULT_SCREEN_SETTINGS.boardOrder;
  const boardOrder = rawOrder.filter((board) => SCREEN_MARKET_BOARDS.includes(board));
  SCREEN_MARKET_BOARDS.forEach((board) => {
    if (!boardOrder.includes(board)) boardOrder.push(board);
  });

  const visibleStats = {};
  SCREEN_MARKET_BOARDS.forEach((board) => {
    visibleStats[board] = source.visibleStats?.[board] !== false;
  });

  const visibleStatus = {
    auto: source.visibleStatus?.auto !== false,
    lastUpdated: source.visibleStatus?.lastUpdated !== false,
    fx: source.visibleStatus?.fx !== false,
    manual: source.visibleStatus?.manual !== false,
    manualHint: source.visibleStatus?.manualHint !== false,
  };

  const statusPosition = ["summary", "title", "controls", "hidden"].includes(source.statusPosition)
    ? source.statusPosition
    : DEFAULT_SCREEN_SETTINGS.statusPosition;

  return { navOrder, resourceOrder, resourceLabels, boardOrder, statusPosition, visibleStats, visibleStatus };
}

function getSafeMediaKind(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.username || url.password) return "";
    if (getYouTubeEmbedUrl(url)) return "video";
    const path = url.pathname.toLowerCase();
    if (/\/api\/board\/media\/[a-z0-9-]+$/i.test(path)) return "image";
    if (/\.(png|jpe?g|gif|webp|avif)$/.test(path)) return "image";
    if (/\.(mp4|webm|ogv)$/.test(path)) return "video";
    return "";
  } catch (_error) {
    return "";
  }
}

function getYouTubeEmbedUrl(value) {
  try {
    const url = value instanceof URL ? value : new URL(String(value || ""));
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.username || url.password) return "";
    const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
    let videoId = "";
    if (host === "youtu.be") {
      videoId = url.pathname.split("/").filter(Boolean)[0] || "";
    } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const parts = url.pathname.split("/").filter(Boolean);
      if (url.pathname === "/watch") {
        videoId = url.searchParams.get("v") || "";
      } else if (parts[0] === "shorts" || parts[0] === "embed") {
        videoId = parts[1] || "";
      }
    }
    return /^[A-Za-z0-9_-]{11}$/.test(videoId) ? `https://www.youtube-nocookie.com/embed/${videoId}` : "";
  } catch (_error) {
    return "";
  }
}

function normalizePasswordHash(value) {
  const hash = cleanBoardText(value, 128);
  return /^[a-f0-9]{64}$/i.test(hash) ? hash.toLowerCase() : "";
}

function normalizeBoardComment(raw, fallback = {}) {
  const createdAt = Number(raw?.createdAt || fallback.createdAt || Date.now());
  const body = cleanBoardText(raw?.body, 3000);
  const parentId = cleanBoardText(raw?.parentId || raw?.replyToId || fallback.parentId, 80);
  if (!body) return null;
  return {
    id: cleanBoardText(raw?.id || fallback.id || `comment-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`, 80),
    authorMemberId: /^[0-9a-f-]{36}$/i.test(String(raw?.authorMemberId || fallback.authorMemberId || ""))
      ? String(raw?.authorMemberId || fallback.authorMemberId)
      : "",
    author: cleanBoardText(raw?.author || "익명", 40) || "익명",
    body,
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
    passwordHash: normalizePasswordHash(raw?.passwordHash),
    ...(parentId ? { parentId, depth: 1 } : {}),
  };
}

function normalizeBoardPost(raw, fallback = {}) {
  const createdAt = Number(raw?.createdAt || fallback.createdAt || Date.now());
  const mediaUrls = Array.isArray(raw?.mediaUrls)
    ? raw.mediaUrls
        .map((url) => cleanBoardText(url, 1000))
        .filter((url, index, list) => getSafeMediaKind(url) && list.indexOf(url) === index)
        .slice(0, BOARD_MAX_MEDIA)
    : [];
  const title = cleanBoardText(raw?.title, 120);
  const body = cleanBoardText(raw?.body, 20000);
  if (!title || !body) return null;
  const comments = Array.isArray(raw?.comments)
    ? raw.comments
        .map((comment) => normalizeBoardComment(comment))
        .filter(Boolean)
        .sort((a, b) => a.createdAt - b.createdAt)
        .slice(0, BOARD_MAX_COMMENTS)
    : [];
  return {
    id: cleanBoardText(raw?.id || fallback.id || `post-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`, 80),
    authorMemberId: /^[0-9a-f-]{36}$/i.test(String(raw?.authorMemberId || fallback.authorMemberId || ""))
      ? String(raw?.authorMemberId || fallback.authorMemberId)
      : "",
    category: normalizeBoardCategory(raw?.category),
    title,
    author: cleanBoardText(raw?.author || "익명", 40) || "익명",
    body,
    htmlEnabled: Boolean(raw?.htmlEnabled),
    mediaUrls,
    comments,
    passwordHash: normalizePasswordHash(raw?.passwordHash),
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
    updatedAt: Number.isFinite(Number(raw?.updatedAt)) ? Number(raw.updatedAt) : undefined,
    contentRevision: Number.isSafeInteger(raw?.contentRevision) && raw.contentRevision >= 1 ? raw.contentRevision : 1,
    views: Math.max(0, Math.floor(Number(raw?.views) || 0)),
    likes: Math.max(0, Math.floor(Number(raw?.likes) || 0)),
  };
}

function hasUnsafeBoardHtml(raw) {
  if (!raw || !Boolean(raw.htmlEnabled)) return false;
  const html = String(raw.body || "");
  if (/<\s*\/?\s*(?:script|style|iframe|object|embed|applet|form|input|button|textarea|select|option|link|meta|base|svg|math|template|canvas|audio)\b/i.test(html)) {
    return true;
  }
  if (/\s(?:on[a-z0-9_-]+|srcdoc|xlink:href|xmlns)\s*=/i.test(html)) return true;
  return /\s(?:href|src|poster)\s*=\s*(?:["']\s*)?(?:javascript|vbscript|data)\s*:/i.test(html);
}

function normalizeBoardCategory(category) {
  return normalizeBoardCategoryValue(category) || "free";
}

function normalizeBoardCategoryValue(category) {
  return cleanBoardText(category, 40).replace(/\s+/g, " ").trim().toLowerCase();
}

function normalizeBoardCategoryLabel(label) {
  return cleanBoardText(label, 40).replace(/\s+/g, " ").trim();
}

function normalizeBoardCategoryItem(raw) {
  const source = raw && typeof raw === "object" ? raw : { value: raw, label: raw };
  const rawLabel = normalizeBoardCategoryLabel(source.label || source.name || source.title || "");
  let value = normalizeBoardCategoryValue(source.value || source.id || source.category || rawLabel);
  let label = rawLabel;
  if (!value && label) value = normalizeBoardCategoryValue(label);
  if (!value || value === "all") return null;
  if (!label) {
    label = DEFAULT_BOARD_CATEGORIES.find((item) => item.value === value)?.label || value;
  }
  return { value, label };
}

function normalizeBoardCategories(raw) {
  const source = Array.isArray(raw) && raw.length ? raw : DEFAULT_BOARD_CATEGORIES;
  const seen = new Set();
  const categories = [];
  for (const item of source) {
    const normalized = normalizeBoardCategoryItem(item);
    if (!normalized || seen.has(normalized.value)) continue;
    seen.add(normalized.value);
    categories.push(normalized);
    if (categories.length >= BOARD_CATEGORY_LIMIT) break;
  }
  if (!seen.has("free")) {
    categories.unshift({ value: "free", label: "자유게시판" });
  }
  return categories.slice(0, BOARD_CATEGORY_LIMIT);
}

function getKstDateKey(now = Date.now()) {
  return new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function getKstMonthKey(now = Date.now()) {
  return getKstDateKey(now).slice(0, 7);
}

function getKstHourKey(now = Date.now()) {
  return new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 13);
}

function getKstWeekKey(now = Date.now()) {
  const date = new Date(now + 9 * 60 * 60 * 1000);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((day + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function normalizeUsageStats(raw) {
  return {
    months: raw && typeof raw.months === "object" && raw.months ? raw.months : {},
    days: raw && typeof raw.days === "object" && raw.days ? raw.days : {},
    hours: raw && typeof raw.hours === "object" && raw.hours ? raw.hours : {},
    totalViews: Math.max(0, Math.floor(Number(raw?.totalViews) || 0)),
    totalBytes: Math.max(0, Math.floor(Number(raw?.totalBytes) || 0)),
    totalApiBytes: Math.max(0, Math.floor(Number(raw?.totalApiBytes) || 0)),
    totalApiRequests: Math.max(0, Math.floor(Number(raw?.totalApiRequests) || 0)),
    totalMediaBytes: Math.max(0, Math.floor(Number(raw?.totalMediaBytes) || 0)),
    totalMediaRequests: Math.max(0, Math.floor(Number(raw?.totalMediaRequests) || 0)),
    firstSeen: Math.max(0, Math.floor(Number(raw?.firstSeen) || 0)),
    lastSeen: Math.max(0, Math.floor(Number(raw?.lastSeen) || 0)),
  };
}

function normalizeUsageBucket(bucket) {
  return {
    views: Math.max(0, Math.floor(Number(bucket?.views) || 0)),
    bytes: Math.max(0, Math.floor(Number(bucket?.bytes) || 0)),
    samples: Math.max(0, Math.floor(Number(bucket?.samples) || 0)),
    apiBytes: Math.max(0, Math.floor(Number(bucket?.apiBytes) || 0)),
    apiRequests: Math.max(0, Math.floor(Number(bucket?.apiRequests) || 0)),
    mediaBytes: Math.max(0, Math.floor(Number(bucket?.mediaBytes) || 0)),
    mediaRequests: Math.max(0, Math.floor(Number(bucket?.mediaRequests) || 0)),
    lastSeen: Math.max(0, Math.floor(Number(bucket?.lastSeen) || 0)),
  };
}

function addUsageBuckets(target, source) {
  const next = normalizeUsageBucket(target);
  const item = normalizeUsageBucket(source);
  next.views += item.views;
  next.bytes += item.bytes;
  next.samples += item.samples;
  next.apiBytes += item.apiBytes;
  next.apiRequests += item.apiRequests;
  next.mediaBytes += item.mediaBytes;
  next.mediaRequests += item.mediaRequests;
  next.lastSeen = Math.max(next.lastSeen, item.lastSeen);
  return next;
}

function buildUsageSeries(stats, now = Date.now()) {
  const hours = [];
  for (let offset = 23; offset >= 0; offset -= 1) {
    const key = getKstHourKey(now - offset * 60 * 60 * 1000);
    hours.push({ key, ...normalizeUsageBucket(stats.hours[key]) });
  }

  const days = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const key = getKstDateKey(now - offset * 24 * 60 * 60 * 1000);
    days.push({ key, ...normalizeUsageBucket(stats.days[key]) });
  }

  const weekKeys = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    weekKeys.push(getKstWeekKey(now - offset * 7 * 24 * 60 * 60 * 1000));
  }
  const weekMap = Object.fromEntries(weekKeys.map((key) => [key, normalizeUsageBucket()]));
  Object.entries(stats.days).forEach(([key, bucket]) => {
    const timestamp = Date.parse(`${key}T00:00:00Z`);
    if (!Number.isFinite(timestamp)) return;
    const weekKey = getKstWeekKey(timestamp - 9 * 60 * 60 * 1000);
    if (weekMap[weekKey]) weekMap[weekKey] = addUsageBuckets(weekMap[weekKey], bucket);
  });
  const weeks = weekKeys.map((key) => ({ key, ...weekMap[key] }));

  const monthKeys = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(now + 9 * 60 * 60 * 1000);
    date.setUTCMonth(date.getUTCMonth() - offset);
    monthKeys.push(date.toISOString().slice(0, 7));
  }
  const months = monthKeys.map((key) => ({ key, ...normalizeUsageBucket(stats.months[key]) }));
  return { hours, days, weeks, months };
}

function pruneUsageStats(stats, now = Date.now()) {
  const monthKeep = new Set();
  for (let offset = 0; offset < 18; offset += 1) {
    const date = new Date(now + 9 * 60 * 60 * 1000);
    date.setUTCMonth(date.getUTCMonth() - offset);
    monthKeep.add(date.toISOString().slice(0, 7));
  }
  Object.keys(stats.months).forEach((key) => {
    if (!monthKeep.has(key)) delete stats.months[key];
  });

  const dayKeep = new Set();
  for (let offset = 0; offset < 120; offset += 1) {
    dayKeep.add(getKstDateKey(now - offset * 24 * 60 * 60 * 1000));
  }
  Object.keys(stats.days).forEach((key) => {
    if (!dayKeep.has(key)) delete stats.days[key];
  });

  const hourKeep = new Set();
  for (let offset = 0; offset < 14 * 24; offset += 1) {
    hourKeep.add(getKstHourKey(now - offset * 60 * 60 * 1000));
  }
  Object.keys(stats.hours).forEach((key) => {
    if (!hourKeep.has(key)) delete stats.hours[key];
  });
  return stats;
}

function publicUsageStats(raw) {
  const stats = normalizeUsageStats(raw);
  const now = Date.now();
  const monthKey = getKstMonthKey(now);
  const dayKey = getKstDateKey(now);
  const month = normalizeUsageBucket(stats.months[monthKey]);
  const day = normalizeUsageBucket(stats.days[dayKey]);
  return {
    monthKey,
    dayKey,
    monthlySoftLimitBytes: GITHUB_PAGES_MONTHLY_SOFT_LIMIT_BYTES,
    month,
    today: day,
    totalViews: stats.totalViews,
    totalBytes: stats.totalBytes,
    totalApiBytes: stats.totalApiBytes,
    totalApiRequests: stats.totalApiRequests,
    totalMediaBytes: stats.totalMediaBytes,
    totalMediaRequests: stats.totalMediaRequests,
    totalMeasuredBytes: stats.totalBytes + stats.totalApiBytes + stats.totalMediaBytes,
    firstSeen: stats.firstSeen,
    lastSeen: stats.lastSeen,
    series: buildUsageSeries(stats, now),
    note: "페이지 전송은 브라우저 측정값이며, API와 첨부파일은 Worker가 응답 크기를 기록합니다. GitHub Pages 공식 청구/집계값은 아닙니다.",
  };
}

async function readBoardPosts(env) {
  if (!env.BOARD_POSTS) {
    throw new Error("board_storage_not_configured");
  }
  const raw = await env.BOARD_POSTS.get(BOARD_POSTS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((post) => normalizeBoardPost(post))
      .filter(Boolean)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, BOARD_MAX_POSTS);
  } catch (_error) {
    return [];
  }
}

async function writeBoardPosts(env, posts) {
  if (!env.BOARD_POSTS) {
    throw new Error("board_storage_not_configured");
  }
  const normalized = (Array.isArray(posts) ? posts : [])
    .map((post) => normalizeBoardPost(post))
    .filter(Boolean)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, BOARD_MAX_POSTS);
  await env.BOARD_POSTS.put(BOARD_POSTS_KEY, JSON.stringify(normalized));
  return normalized;
}

async function readBoardCategories(env) {
  if (!env.BOARD_POSTS) {
    throw new Error("board_storage_not_configured");
  }
  const raw = await env.BOARD_POSTS.get(BOARD_CATEGORIES_KEY);
  if (!raw) return normalizeBoardCategories(DEFAULT_BOARD_CATEGORIES);
  try {
    return normalizeBoardCategories(JSON.parse(raw));
  } catch (_error) {
    return normalizeBoardCategories(DEFAULT_BOARD_CATEGORIES);
  }
}

async function writeBoardCategories(env, categories) {
  if (!env.BOARD_POSTS) {
    throw new Error("board_storage_not_configured");
  }
  const normalized = normalizeBoardCategories(categories);
  await env.BOARD_POSTS.put(BOARD_CATEGORIES_KEY, JSON.stringify(normalized));
  return normalized;
}

async function requireAuth(request, env) {
  if (await isAuthenticated(request, env)) return null;
  return jsonResponse({ error: "auth_required" }, 401, env);
}

async function requireActiveStoredAuth(request, env) {
  const claims = await getRequestSessionClaims(request, env);
  if (!claims) return jsonResponse({ error: "auth_required" }, 401, env);
  if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
  const id = env.BOARD_STORE.idFromName("free-board");
  const response = await env.BOARD_STORE.get(id).fetch(new Request("https://board-store/api/session/check", {
    method: "GET",
    headers: request.headers,
  }));
  return response.ok ? null : jsonResponse({ error: "auth_required" }, 401, env);
}

async function requireBoardAccessStoredAuth(request, env) {
  const claims = await getRequestSessionClaims(request, env);
  if (!claims) return jsonResponse({ error: "auth_required" }, 401, env);
  if (!env.BOARD_STORE) return jsonResponse({ error: "board_access_approval_required" }, 403, env);
  const id = env.BOARD_STORE.idFromName("free-board");
  const response = await env.BOARD_STORE.get(id).fetch(new Request("https://board-store/api/session/check", {
    method: "GET",
    headers: request.headers,
  }));
  if (!response.ok) return jsonResponse({ error: "auth_required" }, 401, env);
  const payload = await response.json().catch(() => null);
  return payload?.role === "admin" || payload?.boardReadApproved === true
    ? null
    : jsonResponse({ error: "board_access_approval_required" }, 403, env);
}

function base64UrlToBytes(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function parseJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value)));
}

function getExpectedGithubOidcAudience(env) {
  return String(env.GITHUB_OIDC_AUDIENCE || GITHUB_OIDC_AUDIENCE);
}

function getExpectedGithubOidcRepository(env) {
  return String(env.GITHUB_OIDC_REPOSITORY || GITHUB_OIDC_REPOSITORY);
}

async function verifyGithubOidcToken(token, env) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("invalid_oidc_token");

  const [headerPart, payloadPart, signaturePart] = parts;
  const header = parseJwtPart(headerPart);
  const claims = parseJwtPart(payloadPart);
  if (header.alg !== "RS256" || !header.kid) throw new Error("unsupported_oidc_token");

  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== GITHUB_OIDC_ISSUER) throw new Error("invalid_oidc_issuer");
  if (claims.aud !== getExpectedGithubOidcAudience(env)) throw new Error("invalid_oidc_audience");
  if (claims.repository !== getExpectedGithubOidcRepository(env)) throw new Error("invalid_oidc_repository");
  if (claims.ref !== "refs/heads/main") throw new Error("invalid_oidc_ref");
  if (Number(claims.nbf || 0) > now + 30 || Number(claims.exp || 0) < now - 30) {
    throw new Error("expired_oidc_token");
  }

  const jwksResponse = await fetch(GITHUB_OIDC_JWKS_URL, {
    headers: { "Accept": "application/json" },
    cf: { cacheTtl: 3600, cacheEverything: true },
  });
  if (!jwksResponse.ok) throw new Error("github_oidc_jwks_failed");
  const jwks = await jwksResponse.json();
  const jwk = (jwks.keys || []).find((key) => key.kid === header.kid);
  if (!jwk) throw new Error("github_oidc_key_not_found");

  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    base64UrlToBytes(signaturePart),
    textEncoder().encode(`${headerPart}.${payloadPart}`)
  );
  if (!ok) throw new Error("invalid_oidc_signature");
  return claims;
}

async function requireGithubOidc(request, env) {
  const token = getBearerToken(request);
  if (!token) return jsonResponse({ error: "oidc_required" }, 401, env);
  try {
    await verifyGithubOidcToken(token, env);
    return null;
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : "invalid_oidc" }, 401, env);
  }
}

function isProtectedContentPath(url) {
  return url.pathname === "/api/coin-issues" || url.pathname.startsWith("/api/coin-issues/")
    || url.pathname === "/api/coin-info"
    || url.pathname === "/api/market-data"
    || url.pathname === "/api/price-difference-fx"
    || url.pathname === "/api/price-difference-quotes"
    || url.pathname === "/api/coinbase-futures"
    || url.pathname === "/api/kucoin-spot"
    || url.pathname === "/api/bithumb-audit"
    || url.pathname === "/api/chain-monitor"
    || url.pathname === "/api/admin/refresh-history"
    || url.pathname === "/api/l2-fees"
    || url.pathname === "/api/l1-fees"
    || url.pathname === "/api/exchange-history"
    || url.pathname === "/api/live-prices"
    || url.pathname === "/api/news"
    || url.pathname === "/api/screen-settings"
    || url.pathname === "/api/audit-adjustments"
    || url.pathname === "/api/usage/beacon"
    || url.pathname === "/api/usage/stats"
    || url.pathname === "/api/board/categories"
    || url.pathname === "/api/board/logs"
    || url.pathname === "/api/board/media"
    || url.pathname.startsWith("/api/board/media/")
    || url.pathname === "/api/board/posts"
    || url.pathname.startsWith("/api/board/posts/");
}

function isBoardAccessPath(url) {
  return url.pathname === "/api/board/categories"
    || url.pathname === "/api/board/media"
    || url.pathname === "/api/board/media/uploads"
    || url.pathname.startsWith("/api/board/media/uploads/")
    || url.pathname.startsWith("/api/board/media/")
    || url.pathname === "/api/board/posts"
    || url.pathname.startsWith("/api/board/posts/");
}

async function isValidPassword(password, env) {
  const passwordHash = await sha256Hex(password || "");
  return timingSafeEqual(passwordHash, env.SITE_PASSWORD_SHA256);
}

async function isAdminPassword(password, env) {
  return isValidPassword(password, env);
}

async function isMatchingPassword(password, storedHash) {
  const hash = normalizePasswordHash(storedHash);
  if (!hash) return false;
  const passwordHash = await sha256Hex(password || "");
  return timingSafeEqual(passwordHash, hash);
}

async function requireAuthOrPassword(request, env, body = null) {
  if (await isAuthenticated(request, env)) return null;
  if (body && await isValidPassword(body.password, env)) return null;
  return jsonResponse({ error: "auth_required" }, 401, env);
}

function withoutPassword(body) {
  if (!body || typeof body !== "object") return {};
  const {
    password: _password,
    adminPassword: _adminPassword,
    postPassword: _postPassword,
    newPostPassword: _newPostPassword,
    commentPassword: _commentPassword,
    ...rest
  } = body;
  return rest;
}

function publicBoardComment(comment) {
  const normalized = normalizeBoardComment(comment);
  if (!normalized) return null;
  const { passwordHash: _passwordHash, ...safeComment } = normalized;
  return safeComment;
}

function publicBoardPost(post) {
  const normalized = normalizeBoardPost(post);
  if (!normalized) return null;
  const { passwordHash: _passwordHash, comments, ...safePost } = normalized;
  safePost.comments = (comments || []).map(publicBoardComment).filter(Boolean);
  safePost.commentCount = safePost.comments.length;
  return safePost;
}

function publicBoardPosts(posts) {
  return (Array.isArray(posts) ? posts : [])
    .map(publicBoardPost)
    .filter(Boolean)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, BOARD_MAX_POSTS);
}

function boardJsonResponse(posts, status, env, extra = {}) {
  const safePosts = publicBoardPosts(posts);
  const body = { posts: safePosts, ...extra };
  if (extra.post) body.post = publicBoardPost(extra.post);
  if (extra.comment) body.comment = publicBoardComment(extra.comment);
  return jsonResponse(body, status, env);
}

function normalizeBoardAdminLog(raw, fallback = {}) {
  if (!raw || typeof raw !== "object") return null;
  const action = cleanBoardText(raw.action || fallback.action, 40);
  if (!["post_update", "post_delete", "comment_delete"].includes(action)) return null;
  const createdAt = Number(raw.createdAt || fallback.createdAt || Date.now());
  const changes = Array.isArray(raw.changes)
    ? raw.changes.map((item) => cleanBoardText(item, 40)).filter(Boolean).slice(0, 8)
    : [];
  return {
    id: cleanBoardText(raw.id || fallback.id || `log-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`, 80),
    action,
    actor: cleanBoardText(raw.actor || fallback.actor || "user", 40),
    postId: cleanBoardText(raw.postId || "", 100),
    title: cleanBoardText(raw.title || "", 160),
    beforeTitle: cleanBoardText(raw.beforeTitle || "", 160),
    changes,
    category: normalizeBoardCategory(raw.category),
    commentId: cleanBoardText(raw.commentId || "", 100),
    commentAuthor: cleanBoardText(raw.commentAuthor || "", 40),
    commentPreview: cleanBoardText(raw.commentPreview || "", 120),
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
  };
}

function publicBoardAdminLogs(logs) {
  return (Array.isArray(logs) ? logs : [])
    .map((log) => normalizeBoardAdminLog(log))
    .filter(Boolean)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, BOARD_ADMIN_LOG_LIMIT);
}

async function canManagePost(post, body, env) {
  if (await isAdminPassword(body?.adminPassword || "", env)) return true;
  return isMatchingPassword(body?.postPassword || body?.password || "", post?.passwordHash || "");
}

async function canManageComment(comment, body, env) {
  if (await isAdminPassword(body?.adminPassword || "", env)) return true;
  return isMatchingPassword(body?.commentPassword || body?.password || "", comment?.passwordHash || "");
}

async function canManagePostForClaims(post, body, claims, env) {
  if (claims?.role === "admin") return true;
  return claims?.role === "member" && post?.authorMemberId === claims.subject;
}

async function canManageCommentForClaims(comment, body, claims, env) {
  if (claims?.role === "admin") return true;
  return claims?.role === "member" && comment?.authorMemberId === claims.subject;
}

async function canManagePostWithPasswordForClaims(post, body, claims, env) {
  if (!await canManagePostForClaims(post, body, claims, env)) return false;
  return await isAdminPassword(body?.adminPassword || "", env)
    || await isMatchingPassword(body?.postPassword || body?.password || "", post?.passwordHash);
}

async function canDeleteCommentForClaims(comment, body, claims, env) {
  if (!await canManageCommentForClaims(comment, body, claims, env)) return false;
  return await isAdminPassword(body?.adminPassword || "", env)
    || await isMatchingPassword(body?.commentPassword || body?.password || "", comment?.passwordHash);
}

async function readBoundedRequestBody(request, maxBytes) {
  if (Number(request.headers.get("Content-Length")) > maxBytes) {
    await request.body?.cancel();
    return null;
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function jsonRequestWithoutPassword(request, body) {
  const headers = new Headers(request.headers);
  headers.set("Content-Type", "application/json");
  return new Request(request.url, {
    method: request.method,
    headers,
    body: JSON.stringify(withoutPassword(body)),
  });
}

async function parseJsonBody(request) {
  try {
    return await request.json();
  } catch (_error) {
    return null;
  }
}

async function parseJsonOrPlainPasswordBody(request) {
  const contentType = String(request.headers.get("Content-Type") || "").toLowerCase();
  if (contentType.includes("text/plain")) {
    return { adminPassword: await request.text() };
  }
  return parseJsonBody(request);
}

function getBoardMediaKey(id) {
  return `${BOARD_MEDIA_KEY_PREFIX}${id}`;
}

function getBoardMediaChunkKey(id, index) {
  return `${getBoardMediaKey(id)}:chunk:${index}`;
}

function getBoardMediaUploadKey(uploadId) {
  return `${BOARD_MEDIA_UPLOAD_KEY_PREFIX}${uploadId}`;
}

function getBoardMediaUploadChunkKey(uploadId, index) {
  return `${getBoardMediaUploadKey(uploadId)}:chunk:${index}`;
}

function hasBoardMediaR2(env) {
  return Boolean(env?.BOARD_MEDIA_BUCKET && typeof env.BOARD_MEDIA_BUCKET.put === "function");
}

function hasBackupR2(env) {
  return Boolean(env?.BACKUP_BUCKET && typeof env.BACKUP_BUCKET.put === "function");
}

function getBackupDateKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

async function encryptBackupJson(value, env) {
  const secret = String(env?.BACKUP_ENCRYPTION_KEY || env?.SESSION_SECRET || "");
  if (secret.length < 32) throw new Error("backup_encryption_secret_not_configured");
  const encoder = new TextEncoder();
  const keyBytes = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`coin-site-backup-v${BACKUP_SCHEMA_VERSION}:${secret}`)
  );
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(value));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext));
  const output = new Uint8Array(4 + iv.byteLength + ciphertext.byteLength);
  output.set([0x43, 0x42, 0x4b, BACKUP_SCHEMA_VERSION], 0);
  output.set(iv, 4);
  output.set(ciphertext, 4 + iv.byteLength);
  return output;
}

async function* encryptBackupFrames(strings, env) {
  const secret = String(env?.BACKUP_ENCRYPTION_KEY || env?.SESSION_SECRET || "");
  if (secret.length < 32) throw new Error("backup_encryption_secret_not_configured");
  const encoder = new TextEncoder();
  const keyBytes = await crypto.subtle.digest("SHA-256", encoder.encode(`coin-site-backup-v2:${secret}`));
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt"]);
  const header = new Uint8Array(20);
  header.set([0x43, 0x42, 0x4b, 2]);
  crypto.getRandomValues(header.subarray(4));
  yield header;
  let index = 0;
  const frame = async (plaintext, final) => {
    if (index >= 0xffffffff) throw new Error("backup_frame_limit");
    // Bind each frame to this file, its position and the authenticated end marker.
    const aad = new Uint8Array(25);
    aad.set(header);
    new DataView(aad.buffer).setUint32(20, index++);
    aad[24] = final ? 1 : 0;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, plaintext));
    const output = new Uint8Array(17 + ciphertext.byteLength);
    output[0] = aad[24];
    new DataView(output.buffer).setUint32(1, ciphertext.byteLength);
    output.set(iv, 5);
    output.set(ciphertext, 17);
    return output;
  };
  const pending = new Uint8Array(BACKUP_FRAME_BYTES);
  let used = 0;
  for await (const text of strings) {
    // Slice before UTF-8 encoding so a large JSON value never needs a full byte copy.
    for (let start = 0; start < text.length;) {
      let end = Math.min(text.length, start + Math.floor(BACKUP_FRAME_BYTES / 3));
      const last = text.charCodeAt(end - 1);
      if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
      const bytes = encoder.encode(text.slice(start, end));
      for (let offset = 0; offset < bytes.byteLength;) {
        const length = Math.min(pending.byteLength - used, bytes.byteLength - offset);
        pending.set(bytes.subarray(offset, offset + length), used);
        used += length;
        offset += length;
        if (used === pending.byteLength) {
          yield await frame(pending, false);
          used = 0;
        }
      }
      start = end;
    }
  }
  if (used) yield await frame(pending.subarray(0, used), false);
  yield await frame(new Uint8Array(), true);
}

async function putEncryptedBackup(bucket, key, strings, env, metadata) {
  const upload = await bucket.createMultipartUpload(key, {
    httpMetadata: { contentType: "application/octet-stream" }, customMetadata: metadata,
  });
  const buffer = new Uint8Array(BACKUP_UPLOAD_PART_BYTES);
  let used = 0, encryptedBytes = 0;
  const parts = [];
  const flush = async () => {
    if (parts.length >= 10000) throw new Error("backup_upload_part_limit");
    parts.push(await upload.uploadPart(parts.length + 1, buffer.subarray(0, used)));
    used = 0;
  };
  try {
    for await (const chunk of encryptBackupFrames(strings, env)) {
      encryptedBytes += chunk.byteLength;
      for (let offset = 0; offset < chunk.byteLength;) {
        const length = Math.min(buffer.byteLength - used, chunk.byteLength - offset);
        buffer.set(chunk.subarray(offset, offset + length), used);
        used += length;
        offset += length;
        if (used === buffer.byteLength) await flush();
      }
    }
    if (used) await flush();
    await upload.complete(parts);
    return { encryptedBytes, uploadParts: parts.length, formatVersion: 2 };
  } catch (error) {
    try { await upload.abort(); } catch (_abortError) { console.error("backup_upload_abort_failed"); }
    throw error;
  }
}

async function putBackupObjectIfMissing(bucket, key, bytes, metadata = {}) {
  const existing = await bucket.head(key);
  const size = Math.max(0, Math.floor(Number(bytes?.byteLength) || 0));
  if (existing && existing.size === size) return false;
  await bucket.put(key, bytes, {
    httpMetadata: { contentType: "application/octet-stream" },
    customMetadata: Object.fromEntries(
      Object.entries(metadata).map(([name, value]) => [name, String(value ?? "")])
    ),
  });
  return true;
}

async function pruneDatabaseBackups(env, now = Date.now()) {
  if (!hasBackupR2(env)) return 0;
  // Leave a full day between lock expiry and pruning so clock drift cannot make
  // a multi-object delete fail while the oldest snapshot is still protected.
  const cutoff = now - ((BACKUP_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000);
  const deleteKeys = [];
  let cursor;
  do {
    const page = await env.BACKUP_BUCKET.list({ prefix: BACKUP_DATABASE_PREFIX, cursor, limit: 1000 });
    page.objects.forEach((object) => {
      const uploadedAt = object.uploaded instanceof Date
        ? object.uploaded.getTime()
        : new Date(object.uploaded || 0).getTime();
      if (Number.isFinite(uploadedAt) && uploadedAt > 0 && uploadedAt < cutoff) {
        deleteKeys.push(object.key);
      }
    });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (deleteKeys.length) await env.BACKUP_BUCKET.delete(deleteKeys);
  return deleteKeys.length;
}

async function syncBoardMediaToBackup(env, copyLimit = BACKUP_MEDIA_COPY_LIMIT) {
  if (!hasBoardMediaR2(env) || !hasBackupR2(env)) {
    throw new Error("backup_media_storage_not_configured");
  }
  let scanned = 0;
  let copied = 0;
  let cursor;
  do {
    const page = await env.BOARD_MEDIA_BUCKET.list({
      prefix: `${BOARD_MEDIA_R2_KEY_PREFIX}/`,
      cursor,
      limit: 1000,
    });
    for (const sourceInfo of page.objects) {
      scanned += 1;
      const backupKey = `${BACKUP_MEDIA_PREFIX}${sourceInfo.key}`;
      const existing = await env.BACKUP_BUCKET.head(backupKey);
      if (existing && existing.size === sourceInfo.size) continue;
      const source = await env.BOARD_MEDIA_BUCKET.get(sourceInfo.key);
      if (!source) continue;
      await env.BACKUP_BUCKET.put(backupKey, source.body, {
        httpMetadata: source.httpMetadata,
        customMetadata: {
          ...(source.customMetadata || {}),
          sourceKey: sourceInfo.key,
          sourceUploadedAt: sourceInfo.uploaded instanceof Date
            ? sourceInfo.uploaded.toISOString()
            : String(sourceInfo.uploaded || ""),
        },
      });
      copied += 1;
      if (copied >= copyLimit) break;
    }
    if (copied >= copyLimit) break;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { scanned, copied, copyLimit };
}

function getBoardMediaR2ChunkKey(id, index) {
  return `${BOARD_MEDIA_R2_KEY_PREFIX}/${id}/chunks/${index}`;
}

async function readBoardMediaR2Chunk(env, id, index) {
  if (!hasBoardMediaR2(env)) return null;
  const object = await env.BOARD_MEDIA_BUCKET.get(getBoardMediaR2ChunkKey(id, index));
  if (!object) return null;
  return object.arrayBuffer();
}

function normalizeBoardMediaContentType(value) {
  const contentType = String(value || "").split(";")[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(contentType)
    ? contentType
    : "application/octet-stream";
}

function getBoardMediaContentType(request) {
  return normalizeBoardMediaContentType(request.headers.get("Content-Type"));
}

function cleanBoardMediaFileName(value) {
  const fileName = cleanBoardText(value, 180)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/^\.+/, "")
    .trim();
  return fileName || "attachment";
}

function getBoardMediaFileName(request) {
  try {
    const value = decodeURIComponent(String(request.headers.get("X-File-Name") || "").trim());
    return cleanBoardMediaFileName(value);
  } catch (_error) {
    return "attachment";
  }
}

function isSafeBoardMediaUploadId(uploadId) {
  return /^upload-\d+-[a-z0-9-]{8,40}$/i.test(String(uploadId || ""));
}

function isSafeBoardMediaId(id) {
  return /^media-\d+-[a-z0-9-]{8,40}$/i.test(String(id || ""));
}

function getPostBoardMediaIds(post) {
  const ids = new Set();
  const collect = (value) => {
    const pattern = /\/api\/board\/media\/(media-\d+-[a-z0-9-]{8,40})(?:[?#\s|\]]|$)/gi;
    const text = String(value || "");
    let match;
    while ((match = pattern.exec(text))) {
      if (isSafeBoardMediaId(match[1])) ids.add(match[1]);
    }
  };
  collect(post?.body);
  (Array.isArray(post?.mediaUrls) ? post.mediaUrls : []).forEach(collect);
  return ids;
}

function parseBoardMediaUploadRoute(url) {
  const chunkMatch = url.pathname.match(/^\/api\/board\/media\/uploads\/([^/]+)\/chunks\/(\d+)$/);
  if (chunkMatch) {
    return {
      action: "chunk",
      uploadId: decodeURIComponent(chunkMatch[1]),
      index: Math.max(0, Math.floor(Number(chunkMatch[2]) || 0)),
    };
  }
  const completeMatch = url.pathname.match(/^\/api\/board\/media\/uploads\/([^/]+)\/complete$/);
  if (completeMatch) {
    return {
      action: "complete",
      uploadId: decodeURIComponent(completeMatch[1]),
    };
  }
  return null;
}

async function readBoardMediaFromKv(env, id) {
  if (!env.BOARD_POSTS) throw new Error("board_storage_not_configured");
  const metadata = await env.BOARD_POSTS.get(`${getBoardMediaKey(id)}:meta`, { type: "json" });
  if (!metadata) return null;
  const contentType = String(metadata.contentType || "application/octet-stream");
  if (metadata?.storage === "r2" && hasBoardMediaR2(env)) {
    return {
      contentType,
      fileName: metadata.fileName,
      size: metadata.size,
      chunkCount: Math.max(0, Math.floor(Number(metadata.chunkCount) || 0)),
      readChunk: (index) => readBoardMediaR2Chunk(env, id, index),
    };
  }
  if (metadata?.chunkCount) {
    return {
      contentType,
      fileName: metadata.fileName,
      size: metadata.size,
      chunkCount: Math.max(0, Math.floor(Number(metadata.chunkCount) || 0)),
      readChunk: (index) => env.BOARD_POSTS.get(getBoardMediaChunkKey(id, index), { type: "arrayBuffer" }),
    };
  }
  const bytes = await env.BOARD_POSTS.get(getBoardMediaKey(id), { type: "arrayBuffer" });
  if (!metadata || !bytes) return null;
  return { bytes, contentType, fileName: metadata.fileName };
}

async function writeBoardMediaChunks(bytes, writeChunk) {
  const chunkCount = Math.ceil(bytes.byteLength / BOARD_MEDIA_CHUNK_BYTES);
  for (let index = 0; index < chunkCount; index += 1) {
    const start = index * BOARD_MEDIA_CHUNK_BYTES;
    const end = Math.min(start + BOARD_MEDIA_CHUNK_BYTES, bytes.byteLength);
    await writeChunk(index, bytes.slice(start, end));
  }
  return chunkCount;
}

async function writeBoardMediaToKv(request, env) {
  if (!env.BOARD_POSTS) throw new Error("board_storage_not_configured");
  const contentType = getBoardMediaContentType(request);
  if (!contentType) return jsonResponse({ error: "unsupported_media_type" }, 415, env);
  const bytes = await request.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > BOARD_MEDIA_MAX_BYTES) {
    return jsonResponse({ error: "media_too_large" }, 413, env);
  }
  const id = `media-${Date.now()}-${crypto.randomUUID().slice(0, 12)}`;
  const chunkCount = await writeBoardMediaChunks(bytes, (index, chunk) => (
    env.BOARD_POSTS.put(getBoardMediaChunkKey(id, index), chunk)
  ));
  await env.BOARD_POSTS.put(`${getBoardMediaKey(id)}:meta`, JSON.stringify({
    contentType,
    fileName: getBoardMediaFileName(request),
    createdAt: Date.now(),
    size: bytes.byteLength,
    chunkCount,
  }));
  const url = new URL(request.url);
  url.pathname = `/api/board/media/${id}`;
  url.search = "";
  return jsonResponse({ id, url: url.toString(), contentType, fileName: getBoardMediaFileName(request), size: bytes.byteLength }, 201, env);
}

async function handleBoardMedia(request, env, url) {
  if (env.BOARD_STORE) {
    const id = env.BOARD_STORE.idFromName("free-board");
    return env.BOARD_STORE.get(id).fetch(request);
  }
  if (request.method === "POST" && (url.pathname === "/api/board/media/uploads" || parseBoardMediaUploadRoute(url))) {
    return jsonResponse({ error: "chunk_upload_storage_not_configured" }, 501, env);
  }
  if (request.method === "POST" && url.pathname === "/api/board/media") {
    return writeBoardMediaToKv(request, env);
  }
  if (request.method === "GET" && url.pathname.startsWith("/api/board/media/")) {
    const id = decodeURIComponent(url.pathname.split("/").pop() || "");
    const media = await readBoardMediaFromKv(env, id);
    if (!media) return jsonResponse({ error: "not_found" }, 404, env);
    return mediaResponse(media, 200, env);
  }
  return jsonResponse({ error: "not_found" }, 404, env);
}

async function handleBoardCategories(request, env) {
  if (env.BOARD_STORE) {
    const id = env.BOARD_STORE.idFromName("free-board");
    return env.BOARD_STORE.get(id).fetch(request);
  }

  if (request.method === "GET") {
    return jsonResponse({ categories: await readBoardCategories(env) }, 200, env);
  }

  if (request.method === "PUT" || request.method === "POST") {
    const body = await parseJsonBody(request);
    if (!await isAdminPassword(body?.adminPassword || body?.password || "", env)) {
      return jsonResponse({ error: "invalid_password" }, 401, env);
    }
    const categories = await writeBoardCategories(env, body?.categories || []);
    return jsonResponse({ categories }, 200, env);
  }

  return jsonResponse({ error: "not_found" }, 404, env);
}

async function handleBoardPosts(request, env, url) {
  if (env.BOARD_STORE) {
    const id = env.BOARD_STORE.idFromName("free-board");
    return env.BOARD_STORE.get(id).fetch(request);
  }

  const postId = decodeURIComponent(url.pathname.replace(/^\/api\/board\/posts\/?/, ""));
  if (request.method === "GET" && url.pathname === "/api/board/posts") {
    return jsonResponse({ posts: await readBoardPosts(env) }, 200, env);
  }

  if (request.method === "POST" && url.pathname === "/api/board/posts") {
    const body = await parseJsonBody(request);
    const authResponse = await requireAuthOrPassword(request, env, body);
    if (authResponse) return authResponse;
    if (hasUnsafeBoardHtml(body)) return jsonResponse({ error: "unsafe_html" }, 400, env);
    const post = normalizeBoardPost(withoutPassword(body), {
      id: `post-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: Date.now(),
    });
    if (!post) return jsonResponse({ error: "invalid_post" }, 400, env);
    const posts = (await readBoardPosts(env)).filter((item) => item.id !== post.id);
    posts.unshift(post);
    return jsonResponse({ posts: await writeBoardPosts(env, posts), post }, 201, env);
  }

  if (request.method === "POST" && postId && url.pathname.endsWith("/view")) {
    const id = postId.replace(/\/view$/, "");
    const posts = await readBoardPosts(env);
    const target = posts.find((post) => post.id === id);
    if (!target) return jsonResponse({ error: "not_found" }, 404, env);
    target.views = Math.max(0, Math.floor(Number(target.views) || 0)) + 1;
    await writeBoardPosts(env, posts);
    return jsonResponse({ posts, post: target }, 200, env);
  }

  if (request.method === "POST" && postId && url.pathname.endsWith("/verify")) {
    const id = postId.replace(/\/verify$/, "");
    const body = await parseJsonBody(request);
    const authResponse = await requireAuthOrPassword(request, env, body);
    if (authResponse) return authResponse;
    const posts = await readBoardPosts(env);
    const target = posts.find((post) => post.id === id);
    if (!target) return jsonResponse({ error: "not_found" }, 404, env);
    return jsonResponse({ ok: true }, 200, env);
  }

  if (request.method === "PUT" && postId) {
    const body = await parseJsonBody(request);
    const authResponse = await requireAuthOrPassword(request, env, body);
    if (authResponse) return authResponse;
    const posts = await readBoardPosts(env);
    const index = posts.findIndex((post) => post.id === postId);
    if (index < 0) return jsonResponse({ error: "not_found" }, 404, env);
    const nextPost = {
      ...posts[index],
      ...withoutPassword(body),
      id: posts[index].id,
      createdAt: posts[index].createdAt,
      views: posts[index].views,
      likes: posts[index].likes,
      updatedAt: Date.now(),
    };
    if (hasUnsafeBoardHtml(nextPost)) return jsonResponse({ error: "unsafe_html" }, 400, env);
    const updated = normalizeBoardPost(nextPost);
    if (!updated) return jsonResponse({ error: "invalid_post" }, 400, env);
    posts[index] = updated;
    return jsonResponse({ posts: await writeBoardPosts(env, posts), post: updated }, 200, env);
  }

  if (request.method === "DELETE" && postId) {
    const body = await parseJsonBody(request.clone());
    const authResponse = await requireAuthOrPassword(request, env, body);
    if (authResponse) return authResponse;
    const posts = await readBoardPosts(env);
    const nextPosts = posts.filter((post) => post.id !== postId);
    if (nextPosts.length === posts.length) return jsonResponse({ error: "not_found" }, 404, env);
    return jsonResponse({ posts: await writeBoardPosts(env, nextPosts), ok: true }, 200, env);
  }

  return jsonResponse({ error: "not_found" }, 404, env);
}

function parsePublishAt(value) {
  const ms = Date.parse(String(value || ""));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

function normalizeNewsItem(entry) {
  const id = Number(entry?.id || 0);
  const publishAt = String(entry?.publishAt || "").trim();
  const publishAtTs = parsePublishAt(publishAt);
  const title = cleanNewsText(entry?.title);
  const content = cleanNewsText(entry?.content);
  if (!id || !publishAtTs || (!title && !content)) return null;

  const item = {
    id,
    publishAt,
    publishAtTs,
    headline: title || "Coinness news",
    summary: makePreview(content || title),
    sourceName: "Coinness",
    articleUrl: `https://coinness.com/news/${id}`,
    originUrl: entry?.link ? String(entry.link).trim() : "",
    originTitle: entry?.linkTitle ? String(entry.linkTitle).trim() : "",
    assetSymbols: coinNewsSymbols(entry),
  };
  return item;
}

function normalizeStoredNewsItem(entry) {
  const id = Number(entry?.id || 0);
  const publishAt = String(entry?.publishAt || "").trim();
  const publishAtTs = Number(entry?.publishAtTs) || parsePublishAt(publishAt);
  const headline = cleanNewsText(entry?.headline || entry?.title || entry?.originalTitle || entry?.name);
  const summary = cleanNewsText(entry?.summary || entry?.contentPreview || entry?.body || entry?.description || entry?.text);
  if (!id || !publishAtTs || (!headline && !summary)) return null;
  const item = {
    id,
    publishAt,
    publishAtTs,
    headline: headline || "Coinness news",
    summary: makePreview(summary || headline, 300),
    sourceName: cleanBoardText(entry?.sourceName || "Coinness", 40) || "Coinness",
    articleUrl: cleanBoardText(entry?.articleUrl || entry?.url || entry?.link || `https://coinness.com/news/${id}`, 1000),
    originUrl: cleanBoardText(entry?.originUrl || entry?.sourceUrl || "", 1000),
    originTitle: cleanNewsText(entry?.originTitle || entry?.linkTitle || "").slice(0, 200),
    assetSymbols: coinNewsSymbols(entry),
  };
  return item;
}

function getNewsStoreLimit(env) {
  const limit = Math.floor(Number(env.NEWS_STORE_LIMIT) || NEWS_STORE_MAX_ITEMS);
  return Math.min(Math.max(limit, NEWS_PAGE_MAX_ITEMS), NEWS_STORE_MAX_ITEMS);
}

function getNewsRequestLimit(value) {
  const limit = Math.floor(Number(value) || NEWS_PAGE_MAX_ITEMS);
  return Math.min(Math.max(limit, 1), NEWS_PAGE_MAX_ITEMS);
}

function getNewsRequestOffset(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}

function sortNewsItems(items) {
  return (Array.isArray(items) ? items : [])
    .map((item) => normalizeStoredNewsItem(item))
    .filter(Boolean)
    .sort((a, b) => (b.publishAtTs - a.publishAtTs) || (b.id - a.id));
}

function mergeNewsItems(existing, incoming, limit) {
  const byId = new Map();
  for (const item of sortNewsItems(existing)) byId.set(String(item.id), item);
  for (const item of sortNewsItems(incoming)) {
    byId.set(String(item.id), { ...(byId.get(String(item.id)) || {}), ...item });
  }
  return sortNewsItems([...byId.values()]).slice(0, limit);
}

function normalizeNewsQuery(value) {
  return cleanNewsText(value).replace(/\s+/g, " ").trim().slice(0, 80);
}

function filterNewsItems(items, query) {
  const normalizedQuery = normalizeNewsQuery(query).toLowerCase();
  if (!normalizedQuery) return sortNewsItems(items);
  return sortNewsItems(items).filter((item) => {
    const haystack = [
      item.headline,
      item.summary,
      item.originTitle,
      item.sourceName,
    ].join(" ").toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}

function newsPageResponse(store, requestUrl, env, extra = {}) {
  const query = normalizeNewsQuery(requestUrl.searchParams.get("q") || "");
  const limit = getNewsRequestLimit(requestUrl.searchParams.get("limit"));
  const offset = getNewsRequestOffset(requestUrl.searchParams.get("offset"));
  const allItems = sortNewsItems(store?.items || []);
  const filteredItems = filterNewsItems(allItems, query);
  const pageItems = filteredItems.slice(offset, offset + limit);
  return jsonResponse({
    source: "coinness",
    mode: "preview",
    fetchedAt: Math.floor(Number(store?.fetchedAt || 0) / 1000) || Math.floor(Date.now() / 1000),
    cached: Boolean(extra.cached),
    stale: Boolean(extra.stale),
    error: extra.error || "",
    query,
    limit,
    offset,
    count: pageItems.length,
    total: filteredItems.length,
    storedCount: allItems.length,
    hasMore: offset + pageItems.length < filteredItems.length,
    nextOffset: offset + pageItems.length,
    items: pageItems,
  }, 200, env);
}

function protectedNewsPayloadFromMarketData(payload) {
  return {
    source: "worker_protected",
    status: "protected",
    retentionDays: 0,
    fetchedAt: Math.max(0, Math.floor(Number(payload?.generatedAt) || Date.now() / 1000)),
    protected: true,
    items: [],
  };
}

function emptyMarketDataPayload() {
  return {
    generatedAt: 0,
    previousGeneratedAt: 0,
    autoRefreshMinutes: 10,
    fxUsdKrw: 0,
    fxSource: "worker_protected",
    boards: Object.fromEntries(SCREEN_MARKET_BOARDS.map(board => [board, []])),
    futures: { binance: [], coinbase: [], bybit: [] },
    coinInfo: {},
    news: {
      source: "worker_protected",
      status: "protected",
      retentionDays: 0,
      fetchedAt: 0,
      protected: true,
      items: [],
    },
    stats: {
      binance: { total: 0, withCap: 0 },
      upbit: { total: 0, withCap: 0 },
      bithumb: { total: 0, withCap: 0 },
      coinbase: { total: 0, withCap: 0 },
      robinhood: { total: 0, withCap: 0 },
      bybit: { total: 0, withCap: 0 },
      bitget: { total: 0, withCap: 0 },
    },
    futuresStats: {
      binance: { total: 0, withCap: 0 },
      coinbase: { total: 0, withCap: 0 },
      bybit: { total: 0, withCap: 0 },
    },
    changes: {},
    notes: {},
    refreshIssues: {},
    protected: true,
  };
}

function unpackSpotBoardRows(value) {
  if (Array.isArray(value)) return value;
  if (!value?.rowTable) return [];
  const { version, columns, rows } = value.rowTable;
  if (version !== 1 || !Array.isArray(columns) || columns.length > 52 || new Set(columns).size !== columns.length
    || !columns.every(key => typeof key === "string" && key.length <= 120) || !Array.isArray(rows) || rows.length > 10000) return null;
  const result = [];
  for (const [index, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== columns.length + 2 || row[0] !== String(index)
      || !Number.isSafeInteger(row[1]) || row[1] < 0 || row[1] >= 2 ** columns.length) return null;
    result.push(Object.fromEntries(columns.flatMap((key, column) => Math.floor(row[1] / 2 ** column) % 2 ? [[key, row[column + 2]]] : [])));
  }
  return result;
}

function normalizeMarketDataPayload(payload) {
  if (!payload || typeof payload !== "object" || !payload.boards || typeof payload.boards !== "object") {
    return null;
  }
  const spotBoards = Object.fromEntries(["bybit", "bitget", "gateio"].map(exchange => [exchange, unpackSpotBoardRows(payload.boards[exchange])]));
  if (Object.values(spotBoards).some(rows => rows === null)) return null;
  const normalized = {
    ...payload,
    boards: {
      binance: Array.isArray(payload.boards.binance) ? payload.boards.binance : [],
      upbit: Array.isArray(payload.boards.upbit) ? payload.boards.upbit : [],
      bithumb: Array.isArray(payload.boards.bithumb) ? payload.boards.bithumb : [],
      coinbase: Array.isArray(payload.boards.coinbase) ? payload.boards.coinbase : [],
      robinhood: Array.isArray(payload.boards.robinhood) ? payload.boards.robinhood : [],
      ...spotBoards,
    },
    futures: {
      binance: Array.isArray(payload.futures?.binance) ? payload.futures.binance : [],
      coinbase: Array.isArray(payload.futures?.coinbase) ? payload.futures.coinbase : [],
      bybit: Array.isArray(payload.futures?.bybit) ? payload.futures.bybit : [],
    },
    coinInfo: payload.coinInfo && typeof payload.coinInfo === "object" ? payload.coinInfo : {},
    stats: payload.stats && typeof payload.stats === "object" ? payload.stats : {},
    futuresStats: payload.futuresStats && typeof payload.futuresStats === "object"
      ? payload.futuresStats
      : {},
    news: protectedNewsPayloadFromMarketData(payload),
    protected: true,
  };
  delete normalized.apywaRatings;
  for (const [board, rows] of Object.entries(normalized.boards)) {
    normalized.boards[board] = rows.map(row => {
      if (!row || typeof row !== "object" || !Object.hasOwn(row, "apywaRating")) return row;
      const clean = { ...row }; delete clean.apywaRating; return clean;
    });
  }
  for (const key of ["stats", "changes", "notes", "spotMarketReferences", "spotMarketCatalogs", "spotMarketStatus"]) {
    if (normalized[key] && Object.hasOwn(normalized[key], "kucoin")) {
      normalized[key] = { ...normalized[key] }; delete normalized[key].kucoin;
    }
  }
  const activeComponent = name => name !== "apywa" && !name.startsWith("kucoin");
  normalized.refreshIssues = Object.fromEntries(Object.entries(normalized.refreshIssues || {}).filter(([name]) => activeComponent(name)));
  if (normalized.refreshHealth?.components && Object.keys(normalized.refreshHealth.components).some(name => !activeComponent(name))) {
    const components = Object.fromEntries(Object.entries(normalized.refreshHealth.components).filter(([name]) => activeComponent(name)));
    normalized.refreshHealth = { ...normalized.refreshHealth, components,
      state: Object.values(components).every(item => item.state === "healthy") ? "healthy" : "degraded",
      needsAttention: Object.values(components).some(item => item.needsAttention),
      events: (normalized.refreshHealth.events || []).filter(event => activeComponent(event.component || "")) };
  }
  return normalized;
}

function marketDataWithoutRefreshHistory(payload) {
  const safe = { ...payload };
  if (payload.refreshHealth && typeof payload.refreshHealth === "object") {
    safe.refreshHealth = { state: payload.refreshHealth.state, needsAttention: payload.refreshHealth.needsAttention === true };
  }
  safe.noticeRefresh = Object.fromEntries(Object.entries(payload.noticeRefresh || {}).map(([name, status]) => [name, status?.error ? { error: true } : {}]));
  if (payload.robinhoodRefresh) safe.robinhoodRefresh = { error: Boolean(payload.robinhoodRefresh.error) };
  delete safe.spotMarketCatalogs;
  if (payload.futuresListings) safe.futuresListings = Object.fromEntries(
    ["binance", "bybit", "okx", "coinbase", "bitget", "gateio"].filter(exchange => payload.futuresListings[exchange]).map(exchange => {
      const entry = payload.futuresListings[exchange];
      return [exchange, { version: entry.version, quoteAsset: entry.quoteAsset, links: entry.links, observedAt: entry.observedAt, assets: entry.assets, assetIds: entry.assetIds,
        ...(entry.error ? { error: true } : {}) }];
    }));
  safe.spotMarketStatus = Object.fromEntries(["bybit", "bitget", "gateio"].map(board => {
    const status = payload.spotMarketStatus?.[board];
    return [board, { usePublicFeed: Boolean(status?.listingsError || status?.quotesError) }];
  }));
  safe.refreshIssues = Object.fromEntries(Object.keys(payload.refreshIssues || {}).map(name => [name, "refresh_delayed"]));
  return safe;
}

function marketDataForScope(payload, scope, sectionOnly = false) {
  const safe = marketDataWithoutRefreshHistory(payload);
  if (!["market", "futures", "ranking", "audit", "search"].includes(scope)) return safe;
  if (sectionOnly && scope !== "market") {
    const sectionKeys = scope === "futures" ? ["futures", "futuresStats"] : scope === "ranking" ? ["defillamaRankings"]
      : scope === "search" ? ["coinInfo"] : ["upbitAudit", "upbitAuditReports", "upbitAssetNames", "upbitAuditMarket", "upbitWalletNetworks", "bithumbAudit"];
    return { generatedAt: safe.generatedAt, snapshotVersion: safe.generatedAt, dataScope: scope, detailsPartial: true, sectionOnly: true,
      ...Object.fromEntries(sectionKeys.filter(key => Object.hasOwn(safe, key)).map(key => [key, safe[key]])) };
  }
  const keys = ["generatedAt", "autoRefreshMinutes", "fxUsdKrw", "fxSource", "boards", "stats", "futuresStats",
    "robinhoodRefresh", "spotMarketReferences", "spotMarketStatus", "marketWalletNetworks", "spotListings", "spotTradingEnds", "futuresListings",
    "spotSpecialTreatment", "scheduledDelistings", "noticeRefresh", "changes", "notes", "refreshIssues", "refreshHealth", "news", "protected"];
  const scoped = Object.fromEntries(keys.filter(key => Object.hasOwn(safe, key)).map(key => [key, safe[key]]));
  scoped.coinInfo = Object.fromEntries(Object.entries(safe.coinInfo || {}).map(([symbol, info]) => [symbol, {
    koreanName: info.koreanName, englishName: info.englishName, logo: info.logo, listings: info.listings, identityOnly: true,
    sources: Object.fromEntries(Object.entries(info.sources || {}).map(([board, source]) => [board,
      { englishName: source.englishName, explorer: source.explorer, explorerUrl: source.explorerUrl }])),
  }]));
  if (scope === "search") scoped.coinInfo = safe.coinInfo;
  if (scope === "futures") scoped.futures = safe.futures;
  if (scope === "ranking") scoped.defillamaRankings = safe.defillamaRankings;
  if (scope === "audit") for (const key of ["upbitAudit", "upbitAuditReports", "upbitAssetNames", "upbitAuditMarket", "upbitWalletNetworks", "bithumbAudit"]) {
    if (Object.hasOwn(safe, key)) scoped[key] = safe[key];
  }
  return { ...scoped, dataScope: scope, detailsPartial: true, snapshotVersion: safe.generatedAt };
}

function emptyExchangeHistoryRecord() {
  return {
    version: 1,
    updatedAt: 0,
    exchanges: Object.fromEntries(EXCHANGE_HISTORY_IDS.map((exchange) => [exchange, {
      latestGeneratedAt: 0,
      total: 0,
      withCap: 0,
      events: [],
    }])),
  };
}

function normalizeExchangeHistoryEvent(event) {
  if (!event || typeof event !== "object") return null;
  const type = event.type === "listed" || event.type === "delisted" ? event.type : "";
  const detectedAt = Math.max(0, Math.floor(Number(event.detectedAt) || 0));
  const symbol = String(event.symbol || "").trim().slice(0, 80);
  const pair = String(event.pair || "").trim().slice(0, 120);
  if (!type || !detectedAt || (!symbol && !pair)) return null;
  return {
    id: String(event.id || `${detectedAt}:${type}:${pair || symbol}`).slice(0, 260),
    type,
    detectedAt,
    symbol,
    pair,
    name: String(event.name || symbol || pair).trim().slice(0, 160),
    marketCapUsd: Number.isFinite(Number(event.marketCapUsd)) && Number(event.marketCapUsd) > 0
      ? Number(event.marketCapUsd)
      : null,
    beforeTotal: Math.max(0, Math.floor(Number(event.beforeTotal) || 0)),
    afterTotal: Math.max(0, Math.floor(Number(event.afterTotal) || 0)),
    beforeWithCap: Math.max(0, Math.floor(Number(event.beforeWithCap) || 0)),
    afterWithCap: Math.max(0, Math.floor(Number(event.afterWithCap) || 0)),
  };
}

function normalizeExchangeHistoryRecord(value) {
  const fallback = emptyExchangeHistoryRecord();
  if (!value || typeof value !== "object") return fallback;
  for (const exchange of EXCHANGE_HISTORY_IDS) {
    const source = value.exchanges?.[exchange];
    fallback.exchanges[exchange] = {
      latestGeneratedAt: Math.max(0, Math.floor(Number(source?.latestGeneratedAt) || 0)),
      total: Math.max(0, Math.floor(Number(source?.total) || 0)),
      withCap: Math.max(0, Math.floor(Number(source?.withCap) || 0)),
      events: (Array.isArray(source?.events) ? source.events : [])
        .map(normalizeExchangeHistoryEvent)
        .filter(Boolean)
        .sort((a, b) => b.detectedAt - a.detectedAt)
        .slice(0, EXCHANGE_HISTORY_MAX_EVENTS),
    };
  }
  fallback.updatedAt = Math.max(0, Math.floor(Number(value.updatedAt) || 0));
  return fallback;
}

async function fetchSeedNewsItems(env) {
  const seedUrl = String(env.NEWS_SEED_URL || "").trim();
  if (!seedUrl) return [];
  try {
    const response = await fetch(seedUrl, {
      signal: AbortSignal.timeout(8000),
      headers: {
        "Accept": "application/javascript,text/javascript,text/plain,*/*",
        "Cache-Control": "no-cache",
      },
    });
    if (!response.ok) return [];
    const text = await response.text();
    const match = text.match(/window\.BOARD_DATA\s*=\s*([\s\S]*?);?\s*$/);
    if (!match) return [];
    const parsed = JSON.parse(match[1].replace(/;\s*$/, ""));
    return Array.isArray(parsed?.news?.items) ? parsed.news.items.map(normalizeStoredNewsItem).filter(Boolean) : [];
  } catch (_error) {
    return [];
  }
}

let lastGoodNews = null;
let cachedNews = null;
let cachedNewsAtMs = 0;

function getNewsCacheMs(env) {
  const seconds = Math.max(60, Math.floor(Number(env.NEWS_CACHE_SECONDS) || DEFAULT_NEWS_CACHE_SECONDS));
  return seconds * 1000;
}

async function fetchCoinnessNews(env) {
  const limit = Math.min(Math.max(Number(env.NEWS_LIMIT || NEWS_PAGE_MAX_ITEMS), 1), NEWS_PAGE_MAX_ITEMS);
  const query = new URLSearchParams({ languageCode: "ko", limit: String(limit) });
  const response = await fetch(`${COINNESS_NEWS_ENDPOINT}?${query.toString()}`, {
    signal: AbortSignal.timeout(8000),
    headers: {
      "Accept": "application/json",
      "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.7,en;q=0.6",
      "Cache-Control": "no-cache",
      "Referer": "https://coinness.com/",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36",
    },
  });
  if (!response.ok) {
    throw new Error(`coinness_fetch_failed:${response.status}`);
  }
  const payload = await response.json();
  const items = Array.isArray(payload)
    ? payload.map((entry) => normalizeNewsItem(entry)).filter(Boolean)
    : [];
  if (!items.length) throw new Error("coinness_empty_feed");
  return {
    source: "coinness",
    mode: "preview",
    fetchedAt: Math.floor(Date.now() / 1000),
    items,
  };
}

async function fetchCoinnessNewsSafely(env) {
  const now = Date.now();
  const cacheMs = getNewsCacheMs(env);
  if (cachedNews && now - cachedNewsAtMs < cacheMs) {
    return {
      ...cachedNews,
      cached: true,
      cacheSeconds: Math.floor(cacheMs / 1000),
    };
  }
  try {
    const news = await fetchCoinnessNews(env);
    if (news.items.length) {
      lastGoodNews = news;
      cachedNews = news;
      cachedNewsAtMs = now;
    }
    return news;
  } catch (error) {
    if (lastGoodNews) {
      return {
        ...lastGoodNews,
        stale: true,
        error: "coinness_fetch_failed",
      };
    }
    return {
      source: "coinness",
      mode: "preview",
      fetchedAt: Math.floor(Date.now() / 1000),
      error: error instanceof Error ? error.message : "coinness_fetch_failed",
      items: [],
    };
  }
}

async function handleLogin(request, env) {
  let body = {};
  try {
    body = await request.json();
  } catch (_error) {
    return jsonResponse({ error: "invalid_json" }, 400, env);
  }
  const passwordHash = await sha256Hex(body.password || "");
  if (!timingSafeEqual(passwordHash, env.SITE_PASSWORD_SHA256)) {
    return jsonResponse({ error: "invalid_password" }, 401, env);
  }
  const token = await createSessionToken(env);
  const headers = new Headers(jsonResponse({ ok: true }, 200, env).headers);
  appendSessionCookies(headers, token);
  return new Response(JSON.stringify(sessionPayload(token)), { status: 200, headers });
}

function handleLogout(env) {
  const headers = new Headers(jsonResponse({ ok: true }, 200, env).headers);
  appendClearedSessionCookies(headers);
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}

async function handleSession(request, env) {
  const authResponse = await requireAuth(request, env);
  if (authResponse) return authResponse;
  const token = await createSessionToken(env);
  const headers = new Headers(jsonResponse({ ok: true }, 200, env).headers);
  appendSessionCookies(headers, token);
  return new Response(JSON.stringify(sessionPayload(token)), { status: 200, headers });
}

export class ChainProbe extends WorkerEntrypoint {
  async probe(ids, previous, at, deadlineAt) {
    const now = Date.now();
    if (!Number.isFinite(at) || Math.abs(now - at) > 300000
      || !Number.isFinite(deadlineAt) || deadlineAt > now + 60000) throw new Error("invalid_probe_clock");
    return probeChainMonitorBatch(ids, previous || {}, fetch, at, deadlineAt);
  }
}

export class BoardStore {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.mediaUploadOperations = new Map();
    this.mediaUploadCleanupPromise = null;
    this.comparisonFxPromise = null;
    this.comparisonQuotePromises = new Map();
    this.comparisonCatalogPromises = new Map();
    this.boardPostsOperation = Promise.resolve();
    this.l2FeesPromise = null;
    this.chainMonitorPromise = null;
    this.chainAlertDeliveryPromise = null;
    this.exchangeAlertPromise = null;
    this.walletNoticeStartedAt = Date.now();
    this.walletNoticeQueue = new Map();
    this.fastNotices = new FastExchangeNotices(state, env, async (source, rows, now, transport) => {
      const listings = await deliverExchangeAlerts(state.storage, env,
      previous => source === "upbit" && transport === "fast_poll" ? collectUpbitPoll(previous, rows, now, this.fastNotices.fetcher, true)
        : collectFastExchangeNotice(previous, source, rows, now), event => this.formatExchangeNotice(event, now), this.fastNotices.fetcher, now, () => this.scheduleNativeDelivery());
      if (source === 'upbit') {
        for (const row of rows) if (walletNoticeCandidate(row.title || '')) this.walletNoticeQueue.set(String(row.uuid || row.id), row);
        while (this.walletNoticeQueue.size > 40) this.walletNoticeQueue.delete(this.walletNoticeQueue.keys().next().value);
        this.drainWalletNotices(now);
      }
      return listings;
    }, { pollBithumb: false });
    if (state.waitUntil) state.waitUntil(this.readMarketData().catch(() => {}));
  }

  async alarm() { await this.fastNotices.sync({ background: true }); this.drainWalletNotices(); }

  drainWalletNotices(now = Date.now()) {
    if (this.walletNoticeDelivery || !this.walletNoticeQueue.size || now < (this.walletNoticeRetryAt || 0)) return;
    const batch = [...this.walletNoticeQueue.entries()].slice(0, 20);
    const postpone = retryMs => {
      this.walletNoticeFailures = (this.walletNoticeFailures || 0) + 1;
      this.walletNoticeRetryAt = Date.now() + Math.max(retryMs || 0, Math.min(60000, 5000 * 2 ** Math.min(4, this.walletNoticeFailures - 1)));
    };
    this.walletNoticeDelivery = deliverWalletNotices(this.state.storage, batch.map(([, row]) => row), now, this.walletNoticeStartedAt,
      async targets => {
        const revision = (await this.state.storage.get('chain-alert-config-v1'))?.exposureRevision || '';
        const exposure = await this.readChainAlertExposure(targets);
        return { market: await this.readMarketData(), exposure, revision };
      }, this.fastNotices.fetcher, () => this.scheduleNativeDelivery()).then(result => {
        if (result.pending) postpone(result.retryMs);
        else {
          for (const [id, row] of batch) if (this.walletNoticeQueue.get(id) === row) this.walletNoticeQueue.delete(id);
          this.walletNoticeFailures = 0; this.walletNoticeRetryAt = 0;
        }
      }).catch(() => postpone(0)).finally(() => { this.walletNoticeDelivery = null; });
    this.state.waitUntil?.(this.walletNoticeDelivery);
  }

  async flushDeviceQueue(warm) {
    await flushNativeAlerts(this.state.storage, this.env, fetch, Date.now(), warm ? task => this.state.waitUntil(task) : null);
  }

  scheduleNativeDelivery(warm = false) {
    if (this.nativeDeliveryPromise) {
      if (!warm) this.nativeDeliveryPending = true;
      return;
    }
    const task = this.flushDeviceQueue(warm)
      .catch(() => { console.error('native_delivery_failed'); }).finally(() => {
        this.nativeDeliveryPromise = null;
        if (this.nativeDeliveryPending) {
          this.nativeDeliveryPending = false;
          this.scheduleNativeDelivery();
          return this.nativeDeliveryPromise;
        }
      });
    this.nativeDeliveryPromise = task;
    if (this.state.waitUntil) this.state.waitUntil(task);
  }

  readNoticeSpotInventory() {
    if (this.noticeSpotInventory) return this.noticeSpotInventory;
    this.state.storage.sql.exec('CREATE TABLE IF NOT EXISTS notice_spot_catalog_v1(exchange TEXT PRIMARY KEY, generation INTEGER NOT NULL, data_json TEXT NOT NULL)');
    const result = {}, serialized = new Map();
    for (const row of this.state.storage.sql.exec('SELECT exchange, data_json FROM notice_spot_catalog_v1').toArray()) {
      if (!['binance', 'coinbase', 'robinhood', 'bybit', 'bitget', 'gateio'].includes(row.exchange) || typeof row.data_json !== 'string' || row.data_json.length > 1500000) continue;
      try {
        const record = JSON.parse(row.data_json);
        if (record.version !== 1 || !Array.isArray(record.rows) || record.rows.length > 10000 || !Number.isFinite(record.generation)) continue;
        result[row.exchange] = record; serialized.set(row.exchange, row.data_json);
      } catch { /* An invalid derived record is rebuilt from the protected snapshot. */ }
    }
    this.noticeInventorySerialized = serialized;
    this.noticeSpotInventory = result;
    return result;
  }

  persistNoticeSpotInventory() {
    if (!this.noticeSpotInventory) return;
    try {
      for (const [exchange, record] of Object.entries(this.noticeSpotInventory)) {
        const serialized = JSON.stringify(record);
        if (this.noticeInventorySerialized?.get(exchange) === serialized) continue;
        if (new TextEncoder().encode(serialized).byteLength > 1500000) throw new Error('notice_inventory_limit');
        this.state.storage.sql.exec('INSERT INTO notice_spot_catalog_v1(exchange, generation, data_json) VALUES (?, ?, ?) ON CONFLICT(exchange) DO UPDATE SET generation = excluded.generation, data_json = excluded.data_json WHERE excluded.generation >= notice_spot_catalog_v1.generation',
          exchange, record.generation, serialized);
        this.noticeInventorySerialized.set(exchange, serialized);
      }
      this.noticeInventoryPersistError = false;
    } catch { this.noticeInventoryPersistError = true; }
  }

  updateNoticeSpotIndex(market) {
    if (Number(this.noticeSpotCatalog?.generatedAt) > Number(market?.generatedAt)) return;
    try {
      const next = indexNoticeSpotListings(market, { previousCaps: this.noticeSpotCatalog?.noticeMarketCaps, previousListings: this.readNoticeSpotInventory() });
      if (!next) return;
      this.noticeSpotCatalog = next;
      this.noticeSpotInventory = next.noticeSpotInventory;
      this.persistNoticeSpotInventory();
      this.noticeIndexError = false;
    } catch { this.noticeIndexError = true; }
  }

  noticeCatalogHealth(now = Date.now()) {
    const value = this.noticeSpotCatalog, clock = now / 1000;
    const listings = ['binance', 'coinbase', 'robinhood', 'bybit', 'bitget', 'gateio'].map(exchange => {
      const record = value?.noticeSpotInventory?.[exchange];
      const rows = record?.rows || [];
      const nextAttemptAt = Number(record?.nextAttemptAt) || (Number(record?.attemptedAt) || 0) + 3600;
      return { exchange, checkedAt: Number(record?.checkedAt) || 0, attemptedAt: Number(record?.attemptedAt) || 0, nextAttemptAt, intervalSeconds: 3600, count: rows.length,
        retained: rows.filter(row => row.listingRetained).length,
        delayed: !record?.checkedAt || record.delayed || clock > nextAttemptAt + 900 || record.checkedAt > clock + 60 };
    });
    const caps = value?.noticeMarketCaps;
    const records = [...(caps?.native?.values() || [])].flat();
    const valid = records.filter(row => row.observedAt > 0 && row.observedAt <= clock + 60 && clock - row.observedAt <= 21600);
    const nextAt = Number(caps?.nextAttemptAt) || 0;
    return { version: 1, checkedAt: clock, snapshotAt: Number(value?.generatedAt) || 0,
      indexError: Boolean(this.noticeIndexError), persistenceError: Boolean(this.noticeInventoryPersistError), listings,
      caps: { preparedAt: Number(caps?.preparedAt) || 0, nextAttemptAt: nextAt, intervalSeconds: 300, maxAgeSeconds: 21600,
        count: new Set(valid.map(row => row.symbol)).size, previous: new Set(valid.filter(row => row.previous || clock - row.observedAt > 300).map(row => row.symbol)).size,
        expired: new Set(records.filter(row => clock - row.observedAt > 21600).map(row => row.symbol)).size,
        delayed: !valid.length || !nextAt || clock > nextAt + 900 || Boolean(caps?.retryNeeded) } };
  }

  formatExchangeNotice(event, now = Date.now()) {
    return exchangeNoticeText(event, this.noticeSpotCatalog, { now, multipart: true });
  }

  async refreshExchangeAlerts() {
    if (!this.exchangeAlertPromise) this.exchangeAlertPromise = this.fastNotices.sync().then(() => deliverExchangeAlerts(this.state.storage, this.env,
      async (sources, fetcher, now) => {
        const skip = this.fastNotices.skipMinutePolls(now);
        return collectExchangeNotices(sources, this.fastNotices.fetcher, now, {}, [...skip, "bithumb", "binance_spot", "binance_futures", "binance_tags"]);
      }, event => this.formatExchangeNotice(event), fetch, Date.now(), () => this.scheduleNativeDelivery()))
      .finally(() => { this.exchangeAlertPromise = null; });
    return this.exchangeAlertPromise;
  }

  async refreshChainMonitor() {
    if (!this.chainMonitorPromise) this.chainMonitorPromise = collectChainMonitor(this.state.storage, () => this.readMarketData(), fetch, Date.now(), async (ids, previous, at, deadlineAt) => {
      // Separate request budgets without adding billable storage objects.
      try {
        if (!this.env.CHAIN_PROBE?.probe) throw new Error("chain_probe_binding_missing");
        return await this.env.CHAIN_PROBE.probe(ids, previous, at, deadlineAt);
      } catch (error) {
        throw new Error(/subrequest|too many/i.test(error?.message || "") ? "chain_probe_subrequest_limit"
          : /depth|recursive/i.test(error?.message || "") ? "chain_probe_depth_limit" : "chain_probe_dispatch_failed");
      }
    }).then(async value => {
      this.chainMonitorView = this.chainMonitorViewPromise = null;
      if (!this.chainAlertDeliveryPromise) this.chainAlertDeliveryPromise = deliverChainAlerts(this.state.storage, this.env, value, fetch, Date.now(), targets => this.readChainAlertExposure(targets), () => this.scheduleNativeDelivery())
        .catch(() => { console.error("chain_alert_delivery_failed"); }).finally(() => { this.chainAlertDeliveryPromise = null; });
      if (this.state.waitUntil) this.state.waitUntil(this.chainAlertDeliveryPromise);
      else await this.chainAlertDeliveryPromise;
      return value;
    })
      .finally(() => { this.chainMonitorPromise = null; });
    return this.chainMonitorPromise;
  }

  async readChainAlertExposure(targets) {
    const [market, upbit, bithumb] = await Promise.all([this.readMarketData(),
      this.state.storage.get("price-difference-quotes-v1:upbit"), this.state.storage.get("price-difference-quotes-v1:bithumb")]);
    const wanted = new Set(targets.filter(target => target.exchange === "bithumb").map(target => target.symbol));
    const live = Object.fromEntries([...(this.bithumbAuditCache?.values() || [])].map(entry => entry.value).filter(row => wanted.has(row.symbol)).map(row => [row.symbol, row]));
    const now = Date.now();
    const report = [...(Array.isArray(market?.upbitAuditReports) ? market.upbitAuditReports : []), market?.upbitAudit]
      .filter(item => Array.isArray(item?.rows) && item.rows.length && Date.parse(item.referenceAt) > 0 && Date.parse(item.referenceAt) <= now + 60000)
      .sort((a, b) => Date.parse(b.referenceAt) - Date.parse(a.referenceAt))[0];
    let corrections = {};
    if (targets.some(target => target.exchange === "upbit") && /^upbit_asset_report_\d{6}$/.test(report?.reportId || "")) {
      const prefix = `${AUDIT_ADJUSTMENT_PREFIX}${report.reportId}:`;
      const records = await this.state.storage.list({ prefix });
      corrections = { reportId: report.reportId, assets: Object.fromEntries([...records].map(([key, value]) => [key.slice(prefix.length), value])) };
    }
    return buildChainAlertExposure(market, { upbit, bithumb }, targets, now, live, corrections);
  }

  async handleChainMonitorRequest() {
    if (!this.chainMonitorView || this.chainMonitorView.expiresAt <= Date.now()) {
      if (!this.chainMonitorViewPromise) {
        const pending = readChainMonitor(this.state.storage).then(value => {
          const now = Date.now(), view = publicChainMonitor(value, now);
          const entry = { view, expiresAt: Math.min(now + 15000, view.stale ? Infinity : view.checkedAt + 180000) };
          if (this.chainMonitorViewPromise === pending) this.chainMonitorView = entry;
          return entry;
        }).finally(() => { if (this.chainMonitorViewPromise === pending) this.chainMonitorViewPromise = null; });
        this.chainMonitorViewPromise = pending;
      }
    }
    const { view } = this.chainMonitorViewPromise ? await this.chainMonitorViewPromise : this.chainMonitorView;
    const now = Date.now();
    // Cron owns the normal cadence. A stale read may recover a missed run, at most once per minute.
    if (now - view.checkedAt >= 90000 && !this.chainMonitorPromise && now >= (this.chainMonitorRescueAt || 0)) {
      this.chainMonitorRescueAt = now + 60000;
      this.state.waitUntil?.(this.refreshChainMonitor().catch(() => {}));
    }
    return jsonResponse(view, 200, this.env);
  }

  async readMembers(storage = this.state.storage) {
    const stored = await storage.get(MEMBERS_KEY);
    if (!Array.isArray(stored)) return [];
    return stored
      .map((member) => normalizeMemberRecord(member))
      .filter(Boolean)
      .sort((a, b) => b.requestedAt - a.requestedAt)
      .slice(0, MEMBER_MAX_ITEMS);
  }

  async writeMembers(members, storage = this.state.storage) {
    const normalized = (Array.isArray(members) ? members : [])
      .map((member) => normalizeMemberRecord(member))
      .filter(Boolean)
      .sort((a, b) => b.requestedAt - a.requestedAt)
      .slice(0, MEMBER_MAX_ITEMS);
    await storage.put(MEMBERS_KEY, normalized);
    return normalized;
  }

  async mutateMembers(update) {
    return this.state.storage.transaction(async storage => {
      const members = await this.readMembers(storage);
      const result = update(members);
      if (result?.error) return result;
      await this.writeMembers(members, storage);
      return { ...result, members };
    });
  }

  async consumeEmailOtp(requestId, code, purpose) {
    const suppliedHash = await getEmailOtpHash(requestId, code, this.env);
    const prefix = purpose === "password-reset" ? MEMBER_PASSWORD_RESET_KEY_PREFIX : EMAIL_OTP_KEY_PREFIX;
    const expired = purpose === "password-reset" ? "password_reset_expired" : "email_otp_expired";
    const invalid = purpose === "password-reset" ? "invalid_password_reset" : "invalid_email_otp";
    // Consuming the code, checking its current generation and counting failures are one commit.
    return this.state.storage.transaction(async storage => {
      const key = prefix + requestId, record = await storage.get(key);
      if (!record || Number(record.expiresAt) <= Date.now()
        || record.currentKey && await storage.get(record.currentKey) !== requestId) {
        await storage.delete(key);
        await clearCurrentEmailOtp(storage, record, requestId);
        return { error: expired };
      }
      if ((purpose !== "password-reset" && record.purpose !== purpose)
        || (purpose === "login" && !["admin", "member"].includes(record.role))) return { error: invalid };
      const attempts = Math.max(0, Math.floor(Number(record.attempts) || 0));
      if (attempts >= EMAIL_OTP_VERIFY_LIMIT || !timingSafeEqual(String(record.codeHash || ""), suppliedHash)) {
        const nextAttempts = attempts + 1;
        if (nextAttempts >= EMAIL_OTP_VERIFY_LIMIT) {
          await storage.delete(key);
          await clearCurrentEmailOtp(storage, record, requestId);
          return { error: "email_otp_attempts_exceeded" };
        }
        await storage.put(key, { ...record, attempts: nextAttempts });
        return { error: invalid, remainingAttempts: EMAIL_OTP_VERIFY_LIMIT - nextAttempts };
      }
      await storage.delete(key);
      await clearCurrentEmailOtp(storage, record, requestId);
      if (purpose === "password-reset") {
        const member = (await this.readMembers(storage)).find(item => item.id === record.memberId && item.email === record.email && item.status === "active");
        if (!member) return { error: invalid };
        record.authVersion = member.authVersion;
      }
      return { record };
    });
  }

  async reserveEmailOtpSend(rateKey, globalKey) {
    return this.state.storage.transaction(async storage => {
      const now = Date.now(), rate = await storage.get(rateKey) || {}, globalRate = await storage.get(globalKey) || {};
      const retryAt = Math.max(Number(rate.lastSentAt || 0), Number(globalRate.lastSentAt || 0)) + EMAIL_OTP_RESEND_COOLDOWN_MS;
      if (retryAt > now) return jsonResponse({ error: "email_otp_rate_limited", retryAfterSeconds: Math.ceil((retryAt - now) / 1000) }, 429, this.env);
      const inWindow = now - Number(rate.windowStartedAt || 0) < 3600000;
      const inGlobalWindow = now - Number(globalRate.windowStartedAt || 0) < 3600000;
      const count = inWindow ? Math.max(0, Math.floor(Number(rate.count) || 0)) : 0;
      const globalCount = inGlobalWindow ? Math.max(0, Math.floor(Number(globalRate.count) || 0)) : 0;
      if (count >= EMAIL_OTP_HOURLY_LIMIT || globalCount >= EMAIL_OTP_GLOBAL_HOURLY_LIMIT) {
        return jsonResponse({ error: "email_otp_hourly_limit", retryAfterSeconds: 3600 }, 429, this.env);
      }
      await storage.put(rateKey, { windowStartedAt: inWindow ? rate.windowStartedAt : now, count: count + 1, lastSentAt: now });
      await storage.put(globalKey, { windowStartedAt: inGlobalWindow ? globalRate.windowStartedAt : now, count: globalCount + 1, lastSentAt: now });
      return null;
    });
  }

  async getActiveSessionClaims(request) {
    const claims = await getRequestSessionClaims(request, this.env);
    if (!claims) return null;
    const revokedUntil = Number(await this.state.storage.get(`${REVOKED_SESSION_KEY_PREFIX}${claims.nonce}`)) || 0;
    if (revokedUntil > Date.now()) return null;
    if (claims.role === "admin") return { ...claims, boardReadApproved: true, boardWriteApproved: true };
    const member = (await this.readMembers()).find((item) => item.id === claims.subject);
    return member?.status === "active" && member.authVersion === claims.authVersion
      ? { ...claims, boardReadApproved: member.boardReadApproved === true, boardWriteApproved: member.boardWriteApproved === true }
      : null;
  }

  async getBoardAccessClaims(request) {
    const claims = await this.getActiveSessionClaims(request);
    if (!claims) return { claims: null, response: jsonResponse({ error: "auth_required" }, 401, this.env) };
    if (claims.role === "admin" || claims.boardReadApproved === true) return { claims, response: null };
    return {
      claims,
      response: jsonResponse({ error: "board_access_approval_required" }, 403, this.env),
    };
  }

  async requireActiveAuth(request) {
    if (await this.getActiveSessionClaims(request)) return null;
    return jsonResponse({ error: "auth_required" }, 401, this.env);
  }

  coinContentSql() {
    const sql = this.state.storage.sql;
    if (!sql) throw new Error("coin_content_sql_unavailable");
    if (!this.coinContentSchemaReady) {
      sql.exec("CREATE TABLE IF NOT EXISTS coin_content_assets (asset TEXT PRIMARY KEY, manual_total INTEGER NOT NULL, news_total INTEGER NOT NULL, telegram_total INTEGER NOT NULL)");
      sql.exec("CREATE TABLE IF NOT EXISTS coin_content_entries (asset TEXT NOT NULL, id TEXT NOT NULL, source TEXT NOT NULL, section TEXT NOT NULL, created_at INTEGER NOT NULL, summary_json TEXT NOT NULL, post_json TEXT, body_key TEXT, PRIMARY KEY(asset, id))");
      sql.exec("CREATE INDEX IF NOT EXISTS coin_content_page ON coin_content_entries(asset, section, created_at DESC, id ASC)");
      sql.exec("CREATE INDEX IF NOT EXISTS coin_content_source_id ON coin_content_entries(source, id, asset)");
      sql.exec("CREATE INDEX IF NOT EXISTS coin_content_body ON coin_content_entries(body_key) WHERE body_key IS NOT NULL");
      sql.exec("CREATE INDEX IF NOT EXISTS coin_content_repair ON coin_content_entries(asset, id) WHERE source = 'telegram' AND body_key IS NULL");
      sql.exec("CREATE TABLE IF NOT EXISTS coin_content_state (name TEXT PRIMARY KEY, value INTEGER NOT NULL)");
      this.coinContentSchemaReady = true;
    }
    return sql;
  }

  coinContentAssetReady(asset) {
    return this.coinContentSql().exec("SELECT 1 FROM coin_content_assets WHERE asset = ?", asset).toArray().length > 0;
  }

  putCoinContentEntry(asset, post, manual = false) {
    const summary = manual ? post : coinIssueSummary(post), source = manual ? "manual" : post.source;
    this.coinContentSql().exec(`INSERT INTO coin_content_entries(asset, id, source, section, created_at, summary_json, post_json, body_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(asset, id) DO UPDATE SET source=excluded.source,
      section=excluded.section, created_at=excluded.created_at, summary_json=excluded.summary_json,
      post_json=excluded.post_json, body_key=excluded.body_key`,
    asset, post.id, source, source === "coinness" ? "news" : "issues", post.createdAt,
    JSON.stringify(summary), manual ? null : JSON.stringify(post), post.bodyKey || null);
  }

  syncCoinManualIndex(asset, index, post = null, removedId = "") {
    if (post) this.putCoinContentEntry(asset, coinIssueSummary(post), true);
    if (removedId) this.coinContentSql().exec("DELETE FROM coin_content_entries WHERE asset = ? AND id = ?", asset, removedId);
    this.coinContentSql().exec("UPDATE coin_content_assets SET manual_total = ? WHERE asset = ?", index.length, asset);
  }

  syncCoinAutomaticIndex(asset, old, next) {
    const oldById = new Map(old.map(post => [post.id, post])), ids = new Set(next.map(post => post.id));
    for (const post of old) if (!ids.has(post.id)) this.coinContentSql().exec("DELETE FROM coin_content_entries WHERE asset = ? AND id = ?", asset, post.id);
    for (const post of next) if (JSON.stringify(oldById.get(post.id)) !== JSON.stringify(post)) this.putCoinContentEntry(asset, post);
    this.coinContentSql().exec("UPDATE coin_content_assets SET news_total = ?, telegram_total = ? WHERE asset = ?",
      next.filter(post => post.source === "coinness").length, next.filter(post => post.source === "telegram").length, asset);
  }

  async ensureCoinContentAsset(asset, createEmpty = false) {
    if (this.coinContentAssetReady(asset)) return true;
    this.coinContentMigrations ||= new Map();
    if (this.coinContentMigrations.has(asset)) {
      const ready = await this.coinContentMigrations.get(asset);
      return !ready && createEmpty ? this.ensureCoinContentAsset(asset, true) : ready;
    }
    // The SQL projection is rebuildable; canonical KV records and backup keys stay unchanged.
    const pending = this.state.storage.transaction(async storage => {
      if (this.coinContentAssetReady(asset)) return true;
      const manualValue = await storage.get(COIN_ISSUES_PREFIX + "index:" + asset);
      const automaticValue = await storage.get(COIN_ISSUES_PREFIX + "auto:" + asset);
      if (manualValue === undefined && automaticValue === undefined && !createEmpty) return false;
      const manual = manualValue || [], automatic = automaticValue || [];
      for (const post of manual) this.putCoinContentEntry(asset, post, true);
      for (const post of automatic) this.putCoinContentEntry(asset, post);
      this.coinContentSql().exec("INSERT INTO coin_content_assets(asset, manual_total, news_total, telegram_total) VALUES (?, ?, ?, ?)",
        asset, manual.length, automatic.filter(post => post.source === "coinness").length, automatic.filter(post => post.source === "telegram").length);
      return true;
    }).finally(() => this.coinContentMigrations.delete(asset));
    this.coinContentMigrations.set(asset, pending);
    return pending;
  }

  async ensureCoinAutomaticCatalog() {
    if (this.coinContentSql().exec("SELECT value FROM coin_content_state WHERE name = 'automatic_catalog'").toArray()[0]?.value === 1) return;
    if (this.coinAutomaticCatalogPromise) return this.coinAutomaticCatalogPromise;
    this.coinAutomaticCatalogPromise = (async () => {
      let startAfter;
      for (;;) {
        const batch = await this.state.storage.list({ prefix: COIN_ISSUES_PREFIX + "auto:", limit: 25, ...(startAfter ? { startAfter } : {}) });
        for (const key of batch.keys()) await this.ensureCoinContentAsset(key.slice((COIN_ISSUES_PREFIX + "auto:").length));
        if (batch.size < 25) break;
        startAfter = [...batch.keys()].at(-1);
      }
      await this.state.storage.transaction(async () => {
        this.coinContentSql().exec("INSERT OR REPLACE INTO coin_content_state(name, value) VALUES ('automatic_catalog', 1)");
      });
    })().finally(() => { this.coinAutomaticCatalogPromise = null; });
    return this.coinAutomaticCatalogPromise;
  }

  async readCoinContentPage(asset, section, requested) {
    if (!await this.ensureCoinContentAsset(asset)) return { page: 1, total: 0, records: [], rowsRead: 0 };
    return this.state.storage.transaction(async () => {
      const sql = this.coinContentSql(), counts = sql.exec("SELECT manual_total, news_total, telegram_total FROM coin_content_assets WHERE asset = ?", asset).toArray()[0];
      const total = section === "news" ? counts.news_total : counts.manual_total + counts.telegram_total + (section === "all" ? counts.news_total : 0);
      const page = Number.isSafeInteger(requested) ? Math.max(1, Math.min(Math.max(1, Math.ceil(total / 10)), requested)) : 1;
      const cursor = section === "all"
        ? sql.exec("SELECT summary_json, post_json FROM coin_content_entries WHERE asset = ? ORDER BY created_at DESC, id ASC LIMIT 10 OFFSET ?", asset, (page - 1) * 10)
        : sql.exec("SELECT summary_json, post_json FROM coin_content_entries WHERE asset = ? AND section = ? ORDER BY created_at DESC, id ASC LIMIT 10 OFFSET ?", asset, section, (page - 1) * 10);
      const records = cursor.toArray();
      return { page, total, records, rowsRead: cursor.rowsRead };
    });
  }

  async readCoinAutomaticPost(asset, id) {
    if (!await this.ensureCoinContentAsset(asset)) return null;
    return this.state.storage.transaction(async () => {
      const record = this.coinContentSql().exec("SELECT post_json FROM coin_content_entries WHERE asset = ? AND id = ? AND source <> 'manual'", asset, id).toArray()[0];
      return record ? JSON.parse(record.post_json) : null;
    });
  }

  coinContentCatalog(market) {
    if (this.coinContentCatalogMarket !== market) {
      this.coinContentCatalogMarket = market;
      this.coinContentCatalogValue = coinNewsCatalog(market);
    }
    return this.coinContentCatalogValue;
  }

  async seedCoinIssues(asset) {
    const key = COIN_ISSUES_PREFIX + "index:" + asset;
    if (asset !== "SKY:skyprotocol" || this.skyIssuesSeedChecked) return;
    if (await this.state.storage.get(key) !== undefined) { this.skyIssuesSeedChecked = true; return; }
    this.coinContentSql();
    await this.state.storage.transaction(async storage => {
      if (await storage.get(key) !== undefined) return;
      const now = Date.now();
      const post = { id: "sky-initial-issue", title: "Sky protocol 사태 · stUSDS 관련 이슈",
        body: SKY_ISSUE_BODY, createdAt: now, updatedAt: now, revision: 1 };
      await storage.put(COIN_ISSUES_PREFIX + "post:" + asset + ":" + post.id, post);
      await storage.put(key, [coinIssueSummary(post)]);
      if (this.coinContentAssetReady(asset)) this.syncCoinManualIndex(asset, [coinIssueSummary(post)], post);
    });
    this.skyIssuesSeedChecked = true;
  }

  async handleCoinIssues(request, url) {
    const claims = await this.getActiveSessionClaims(request);
    if (!claims) return jsonResponse({ error: "auth_required" }, 401, this.env);
    const asset = coinIssueAsset(url.searchParams.get("asset"));
    const match = url.pathname.match(/^\/api\/coin-issues(?:\/([a-z0-9-]{1,64}))?$/);
    if (!asset || !match) return jsonResponse({ error: "invalid_coin_asset" }, 400, this.env);
    const id = match[1] || "";
    const section = url.searchParams.get("section") || "all";
    if (!["all", "news", "issues"].includes(section)) return jsonResponse({ error: "invalid_coin_section" }, 400, this.env);
    const belongs = post => section === "all" || (post.source === "coinness" ? "news" : "issues") === section;
    const indexKey = COIN_ISSUES_PREFIX + "index:" + asset;
    if (request.method === "GET") {
      await this.seedCoinIssues(asset);
      if (id) {
        const post = id.startsWith("coinness-") || id.startsWith("telegram-") ? await this.readCoinAutomaticPost(asset, id)
          : await this.state.storage.get(COIN_ISSUES_PREFIX + "post:" + asset + ":" + id);
        if (!post || !belongs(post)) return jsonResponse({ error: "issue_not_found" }, 404, this.env);
        try {
          const resolved = await this.readCoinIssueBody(post, asset, true);
          if (!resolved) return jsonResponse({ error: "issue_source_delayed" }, 503, this.env);
          return this.recordApiResponse(jsonResponse({ post: { ...resolved, ...coinIssueSummary(resolved) } }, 200, this.env));
        } catch (_error) { return jsonResponse({ error: "issue_source_delayed" }, 503, this.env); }
      }
      const requestedPage = Math.floor(Number(url.searchParams.get("page")) || 1);
      const { page, total, records } = await this.readCoinContentPage(asset, section, requestedPage);
      const items = records.map(record => JSON.parse(record.summary_json));
      const includedPosts = [];
      let remainingBytes = COIN_ISSUE_INLINE_PAGE_BYTES;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.bodyBytes > COIN_ISSUE_INLINE_POST_BYTES || remainingBytes <= 0) continue;
        const stored = records[i].post_json ? JSON.parse(records[i].post_json)
          : await this.state.storage.get(COIN_ISSUES_PREFIX + "post:" + asset + ":" + item.id);
        if (!stored || stored.revision !== item.revision || typeof stored.body !== "string") continue;
        const resolved = await this.readCoinIssueBody(stored, asset);
        if (!resolved) continue;
        const post = { ...resolved, ...coinIssueSummary(resolved) };
        const bytes = new TextEncoder().encode(JSON.stringify(post)).byteLength;
        if (bytes > COIN_ISSUE_INLINE_POST_BYTES || bytes > remainingBytes) continue;
        includedPosts.push(post);
        remainingBytes -= bytes;
      }
      return this.recordApiResponse(jsonResponse({
        items, includedPosts, page, section, total, newsSyncDelayed: this.coinNewsSyncFailed === true,
      }, 200, this.env));
    }
    if (!["POST", "PUT", "DELETE"].includes(request.method) || (request.method === "POST" ? Boolean(id) : !id)) {
      return jsonResponse({ error: "method_not_allowed" }, 405, this.env);
    }
    if (claims.role !== "admin") return jsonResponse({ error: "admin_required" }, 403, this.env);
    const body = await parseJsonBody(request);
    if (typeof body?.adminPassword !== "string" || !body.adminPassword) {
      return jsonResponse({ error: "admin_password_required" }, 401, this.env);
    }
    const denied = await this.checkAdminPassword(request, body.adminPassword);
    if (denied) return denied;
    if (id.startsWith("coinness-") || id.startsWith("telegram-")) {
      if (request.method !== "DELETE") return jsonResponse({ error: "automatic_issue_read_only" }, 409, this.env);
      await this.ensureCoinContentAsset(asset, true);
      const result = await this.state.storage.transaction(async storage => {
        const key = COIN_ISSUES_PREFIX + "auto:" + asset;
        const posts = await storage.get(key) || [];
        const old = posts.find(post => post.id === id);
        if (!old) return { error: "issue_not_found", status: 404 };
        if (body.revision !== old.revision) return { error: "issue_conflict", status: 409 };
        const hiddenKey = COIN_ISSUES_PREFIX + "hidden:" + asset;
        const hidden = await storage.get(hiddenKey) || [];
        if (hidden.length >= 1000) return { error: "issue_limit", status: 409 };
        await storage.put(hiddenKey, [...new Set([...hidden, id])]);
        const next = posts.filter(post => post.id !== id);
        await storage.put(key, next);
        this.syncCoinAutomaticIndex(asset, posts, next);
        return { ok: true };
      });
      return jsonResponse(result.error ? { error: result.error } : result, result.status || 200, this.env);
    }
    const creating = request.method === "POST";
    const postId = creating ? String(body.id || "") : id;
    if (creating && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(postId)) {
      return jsonResponse({ error: "invalid_issue_id" }, 400, this.env);
    }
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const text = typeof body.body === "string" ? body.body.replace(/\r\n?/g, "\n").trim() : "";
    if (request.method !== "DELETE" && (!title || title.length > 120 || !text || text.length > 20000
      || new TextEncoder().encode(text).length > 80000)) {
      return jsonResponse({ error: "invalid_issue_text" }, 400, this.env);
    }
    await this.seedCoinIssues(asset);
    await this.ensureCoinContentAsset(asset, true);
    const result = await this.state.storage.transaction(async storage => {
      const postKey = COIN_ISSUES_PREFIX + "post:" + asset + ":" + postId;
      const old = await storage.get(postKey);
      const index = await storage.get(indexKey) || [];
      if (creating && old) return old.title === title && old.body === text
        ? { post: { ...old, author: "관리자" } } : { error: "issue_conflict", status: 409 };
      if (!creating && !old) return { error: "issue_not_found", status: 404 };
      if (!creating && body.revision !== old.revision) return { error: "issue_conflict", status: 409 };
      if (request.method === "DELETE") {
        const next = index.filter(item => item.id !== postId);
        await storage.delete(postKey);
        await storage.put(indexKey, next);
        this.syncCoinManualIndex(asset, next, null, postId);
        return { ok: true };
      }
      const now = Date.now();
      const post = { id: postId, title, body: text, createdAt: old?.createdAt || now,
        updatedAt: now, revision: (old?.revision || 0) + 1 };
      await storage.put(postKey, post);
      const next = [coinIssueSummary(post), ...index.filter(item => item.id !== postId)]
        .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
      await storage.put(indexKey, next);
      this.syncCoinManualIndex(asset, next, post);
      return { post: { ...post, author: "관리자" } };
    });
    return jsonResponse(result.error ? { error: result.error } : result, result.status || (creating ? 201 : 200), this.env);
  }

  async syncCoinNewsSafely() {
    if (!this.coinNewsSyncPromise) {
      this.coinNewsSyncPromise = this.syncCoinNews().then(() => {
        this.coinNewsSyncFailed = false;
        return { ok: true };
      }).catch(async error => {
        this.coinNewsSyncFailed = true;
        console.error("coin_news_sync_failed", String(error?.message || error).slice(0, 120));
        return { ok: false };
      }).finally(() => { this.coinNewsSyncPromise = null; });
    }
    return this.coinNewsSyncPromise;
  }

  async syncCoinNews() {
    const news = await this.readNewsStore();
    const meta = await this.state.storage.get(MARKET_DATA_KEY);
    if (!news.items.length || !meta?.generatedAt) return;
    const stamp = { newsAt: news.fetchedAt, marketAt: meta.generatedAt };
    const previous = await this.state.storage.get(COIN_ISSUES_PREFIX + "auto-sync");
    if (previous?.newsAt === stamp.newsAt && previous?.marketAt === stamp.marketAt) return;
    const market = await this.readMarketData();
    if (!market) throw new Error("coin_news_catalog_unavailable");
    const catalog = this.coinContentCatalog(market), grouped = new Map();
    for (const item of news.items) {
      if (!Number.isSafeInteger(item.id) || item.id <= 0 || item.publishAtTs * 1000 > Date.now() + 60000) continue;
      for (const asset of matchCoinNews(item, catalog)) {
        if (!grouped.has(asset)) grouped.set(asset, []);
        grouped.get(asset).push({ id: `coinness-${item.id}`, title: item.headline.slice(0, 240),
          body: item.summary, source: "coinness", sourceUrl: `https://coinness.com/news/${item.id}`,
          createdAt: item.publishAtTs * 1000, updatedAt: item.publishAtTs * 1000, revision: 1 });
      }
    }
    await this.mergeAutomaticCoinIssues("coinness", grouped, new Set(news.items.map(item => `coinness-${item.id}`)));
    await this.state.storage.put(COIN_ISSUES_PREFIX + "auto-sync", stamp);
  }

  async mergeAutomaticCoinIssues(source, grouped, currentIds) {
    await this.ensureCoinAutomaticCatalog();
    const prefix = COIN_ISSUES_PREFIX + "auto:";
    const knownAssets = new Set(grouped.keys());
    const limit = source === "coinness" ? COIN_NEWS_LIMIT : COIN_TELEGRAM_LIMIT;
    const ids = [...currentIds];
    await this.state.storage.transaction(async () => {
      for (let offset = 0; offset < ids.length; offset += 80) {
        const batch = ids.slice(offset, offset + 80);
        const rows = this.coinContentSql().exec(`SELECT DISTINCT asset FROM coin_content_entries WHERE source = ? AND id IN (${batch.map(() => "?").join(",")})`, source, ...batch).toArray();
        for (const row of rows) knownAssets.add(row.asset);
      }
    });
    let changedAssets = 0;
    for (const asset of knownAssets) {
      await this.ensureCoinContentAsset(asset, true);
      const changed = await this.state.storage.transaction(async storage => {
        const key = prefix + asset, old = await storage.get(key) || [];
        const oldById = new Map(old.map(post => [post.id, post]));
        const hidden = new Set(await storage.get(COIN_ISSUES_PREFIX + "hidden:" + asset) || []);
        const byId = new Map(old.filter(post => post.source === source && !currentIds.has(post.id) && !hidden.has(post.id)).map(post => [post.id, post]));
        for (const post of grouped.get(asset) || []) {
          if (hidden.has(post.id)) continue;
          const previous = oldById.get(post.id);
          const changed = previous && (previous.title !== post.title || previous.body !== post.body || previous.createdAt !== post.createdAt
            || previous.bodyHash !== post.bodyHash || previous.fullText !== post.fullText);
          byId.set(post.id, previous && !changed ? previous : { ...post,
            revision: previous ? previous.revision + 1 : 1, updatedAt: changed ? Date.now() : post.updatedAt });
        }
        const next = [...old.filter(post => post.source !== source && !hidden.has(post.id)),
          ...[...byId.values()].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)).slice(0, limit)]
          .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
        if (JSON.stringify(old) === JSON.stringify(next)) return false;
        await storage.put(key, next);
        this.syncCoinAutomaticIndex(asset, old, next);
        return true;
      });
      if (changed) changedAssets++;
    }
    return { affectedAssets: knownAssets.size, changedAssets };
  }

  async makeTelegramIssuePost(post, id) {
    const base = { id, title: telegramIssueTitle(post.text), body: telegramExcerpt(post.text),
      source: "telegram", sourceName: "@" + post.channel, sourceUrl: post.sourceUrl,
      createdAt: post.createdAt, updatedAt: post.createdAt, revision: 1 };
    if (!TELEGRAM_REPUBLISH_CHANNELS.has(post.channel)) return base;
    const body = post.text.replace(/\r\n?/g, "\n"), bodyBytes = new TextEncoder().encode(body).byteLength;
    if (!body || bodyBytes > TELEGRAM_TEXT_MAX_BYTES) throw new Error("telegram_text_unavailable");
    const bodyHash = await sha256Hex(body), bodyKey = TELEGRAM_BODY_PREFIX + id + ":" + bodyHash;
    const stored = await this.state.storage.get(bodyKey);
    if (stored?.body !== body || stored.sourceUrl !== post.sourceUrl || Date.now() - stored.lastUsedAt >= 1800000) {
      await this.state.storage.put(bodyKey, { body, sourceUrl: post.sourceUrl, lastUsedAt: Date.now() });
    }
    return { ...base, bodyKey, bodyHash, bodyBytes, fullText: true };
  }

  async fetchTelegramOriginal(sourceUrl) {
    const source = telegramSourceParts(sourceUrl);
    if (!source || !TELEGRAM_REPUBLISH_CHANNELS.has(source.channel)) throw new Error("telegram_text_unavailable");
    this.telegramOriginalRequests ||= new Map();
    if (this.telegramOriginalRequests.has(sourceUrl)) return this.telegramOriginalRequests.get(sourceUrl);
    if (this.telegramOriginalRequests.size >= 3) throw new Error("telegram_source_busy");
    const before = String(BigInt(source.id) + 1n);
    const pending = this.fetchTelegramChannel(source.channel, before).then(page => {
      const post = validateTelegramPage(page, source.channel, before).find(post => post.id === source.id);
      if (!post?.text) throw new Error("telegram_text_unavailable");
      return post;
    }).finally(() => this.telegramOriginalRequests.delete(sourceUrl));
    this.telegramOriginalRequests.set(sourceUrl, pending);
    return pending;
  }

  async repairTelegramIssue(post, asset, original = null) {
    if (original) return this.applyTelegramIssueRepair(post, asset, original);
    this.telegramIssueRepairs ||= new Map();
    const key = asset + ":" + post.id;
    if (this.telegramIssueRepairs.has(key)) return this.telegramIssueRepairs.get(key);
    const pending = (async () => {
      const current = await this.readCoinAutomaticPost(asset, post.id);
      if (!current || current.sourceUrl !== post.sourceUrl || current.source !== "telegram") return null;
      const entry = current.fullText && current.bodyKey && await this.state.storage.get(current.bodyKey);
      if (entry?.sourceUrl === current.sourceUrl && typeof entry.body === "string") return current;
      return this.applyTelegramIssueRepair(current, asset, await this.fetchTelegramOriginal(current.sourceUrl));
    })().finally(() => { if (this.telegramIssueRepairs.get(key) === pending) this.telegramIssueRepairs.delete(key); });
    this.telegramIssueRepairs.set(key, pending);
    return pending;
  }

  async applyTelegramIssueRepair(post, asset, source) {
    await this.ensureCoinContentAsset(asset, true);
    const prepared = await this.makeTelegramIssuePost(source, post.id);
    return this.state.storage.transaction(async storage => {
      const key = COIN_ISSUES_PREFIX + "auto:" + asset, posts = await storage.get(key) || [];
      const current = posts.find(item => item.id === post.id && item.sourceUrl === post.sourceUrl && item.source === "telegram");
      if (!current) return null;
      if (current.bodyHash === prepared.bodyHash && current.fullText && current.title === prepared.title) return current;
      const next = { ...current, ...prepared, createdAt: current.createdAt, revision: current.revision + 1, updatedAt: Date.now() };
      const updated = posts.map(item => item === current ? next : item);
      await storage.put(key, updated);
      this.syncCoinAutomaticIndex(asset, posts, updated);
      return next;
    });
  }

  async readCoinIssueBody(post, asset, repair = false) {
    const source = post.source === "telegram" && telegramSourceParts(post.sourceUrl);
    if (!source || !TELEGRAM_REPUBLISH_CHANNELS.has(source.channel)) return post;
    let entry = post.bodyKey && await this.state.storage.get(post.bodyKey);
    if ((!entry || entry.sourceUrl !== post.sourceUrl) && repair) {
      post = await this.repairTelegramIssue(post, asset);
      if (!post) return null;
      entry = await this.state.storage.get(post.bodyKey);
    }
    if (!entry || entry.sourceUrl !== post.sourceUrl || typeof entry.body !== "string") return null;
    return { ...post, body: entry.body };
  }

  async repairTelegramArchive() {
    if (this.telegramArchiveRepairPromise) return this.telegramArchiveRepairPromise;
    this.telegramArchiveRepairPromise = (async () => {
      const previous = await this.state.storage.get(TELEGRAM_BODY_REPAIR_KEY);
      if (previous?.complete || (previous?.checkedAt && Date.now() - previous.checkedAt < TELEGRAM_RETRY_MS)) return previous;
      await this.ensureCoinAutomaticCatalog();
      const targets = new Map();
      const candidates = await this.state.storage.transaction(async () => this.coinContentSql()
        .exec("SELECT asset, post_json FROM coin_content_entries WHERE source = 'telegram' AND body_key IS NULL").toArray());
      for (const candidate of candidates) {
        const post = JSON.parse(candidate.post_json);
        const source = post.source === "telegram" && telegramSourceParts(post.sourceUrl);
        if (!source || !TELEGRAM_REPUBLISH_CHANNELS.has(source.channel) || post.fullText && post.bodyKey) continue;
        if (!targets.has(post.sourceUrl)) targets.set(post.sourceUrl, { source, posts: [] });
        targets.get(post.sourceUrl).posts.push({ asset: candidate.asset, post });
      }
      let attempts = 0, failures = 0, pendingCount = targets.size, after = previous?.after || "";
      const sorted = [...targets.keys()].sort();
      for (const url of [...sorted.filter(url => url > after), ...sorted.filter(url => url <= after)]) {
        const target = targets.get(url);
        if (!target) continue;
        if (attempts++ >= 3) break;
        after = url;
        try {
          const page = validateTelegramPage(await this.fetchTelegramChannel(target.source.channel, String(BigInt(target.source.id) + 1n)),
            target.source.channel, String(BigInt(target.source.id) + 1n));
          const messages = new Map(page.map(post => [post.sourceUrl, post]));
          if (!messages.get(url)?.text) failures++;
          for (const [candidateUrl, candidate] of targets) {
            const original = messages.get(candidateUrl);
            if (!original?.text) continue;
            for (const item of candidate.posts) await this.repairTelegramIssue(item.post, item.asset, original);
            targets.delete(candidateUrl); pendingCount--;
          }
        } catch (_error) { failures++; }
      }
      const status = { checkedAt: Date.now(), complete: pendingCount === 0, pending: pendingCount, failures, after: pendingCount ? after : "" };
      await this.state.storage.put(TELEGRAM_BODY_REPAIR_KEY, status);
      return status;
    })().finally(() => { this.telegramArchiveRepairPromise = null; });
    return this.telegramArchiveRepairPromise;
  }

  async cleanupTelegramBodies() {
    await this.ensureCoinAutomaticCatalog();
    const key = COIN_ISSUES_PREFIX + "telegram-body-gc", previous = await this.state.storage.get(key);
    const batch = await this.state.storage.list({ prefix: TELEGRAM_BODY_PREFIX, limit: 20,
      ...(previous?.after ? { startAfter: previous.after } : {}) });
    for (const bodyKey of batch.keys()) await this.state.storage.transaction(async storage => {
      if (this.coinContentSql().exec("SELECT 1 FROM coin_content_entries WHERE body_key = ? LIMIT 1", bodyKey).toArray().length) return;
      const entry = await storage.get(bodyKey);
      if (entry && entry.lastUsedAt < Date.now() - 3600000) await storage.delete(bodyKey);
    });
    await this.state.storage.put(key, { after: batch.size === 20 ? [...batch.keys()].at(-1) : "" });
  }

  async fetchTelegramChannel(channel, before = "") {
    if (!TELEGRAM_CHANNELS.includes(channel) || (before && !/^[1-9]\d{0,16}$/.test(before))) throw new Error("telegram_preview_invalid");
    const response = await fetch(`https://t.me/s/${channel}${before ? "?before=" + before : ""}`, { redirect: "manual", signal: AbortSignal.timeout(7000),
      headers: { Accept: "text/html" } });
    if (!response.ok) throw new Error(`telegram_feed_http_${response.status}`);
    if (!/text\/html/i.test(response.headers.get("Content-Type") || "")) throw new Error("telegram_feed_content_type");
    const bytes = await readBoundedRequestBody(response, 1024 * 1024);
    if (!bytes) throw new Error("telegram_feed_too_large");
    return parseTelegramPreview(new TextDecoder().decode(bytes), channel);
  }

  async refreshTelegramIssues(continuationOnly = false, force = false) {
    if (this.telegramMatchRepairPromise) return this.telegramMatchRepairPromise.then(() => this.refreshTelegramIssues(continuationOnly, force));
    if (this.telegramRefreshPromise) {
      if (!continuationOnly && this.telegramContinuationOnly || force && !this.telegramRefreshForced) {
        return this.telegramRefreshPromise.then(() => this.refreshTelegramIssues(continuationOnly, force));
      }
      return this.telegramRefreshPromise;
    }
    this.telegramContinuationOnly = continuationOnly;
    this.telegramRefreshForced = force;
    this.telegramRefreshPromise = (async () => {
      const status = await this.state.storage.get(TELEGRAM_STATUS_KEY) || {};
      const queue = TELEGRAM_CHANNELS.filter(channel => !continuationOnly || status[channel]?.pending || status[channel]?.pollSoon || status[channel]?.error
        || status[channel]?.cursorId && status[channel]?.matchVersion !== TELEGRAM_MATCH_VERSION);
      if (!queue.length) return { ok: true, channels: [] };
      const market = await this.readMarketData();
      if (!market) return { ok: false, channels: [] };
      const catalog = this.coinContentCatalog(market), grouped = new Map(), currentIds = new Set(), results = [], audit = [];
      const nextStatus = { ...status };
      const runner = async () => {
        for (let channel; (channel = queue.shift());) {
          const previous = status[channel] || {}, now = Date.now();
          const rematching = Boolean(previous.cursorId && !previous.pending && previous.matchVersion !== TELEGRAM_MATCH_VERSION);
          const cooldown = previous.error ? Math.min(TELEGRAM_CACHE_MS, TELEGRAM_RETRY_MS * 2 ** Math.min(4, Math.max(0, (previous.failures || 1) - 1)))
            : previous.pending || previous.pollSoon ? TELEGRAM_RETRY_MS : TELEGRAM_CACHE_MS;
          const migrating = previous.lastSuccessAt > 0 && ((!previous.cursorId && !previous.pending) || previous.textVersion !== 1 || rematching) && !previous.error;
          if (!force && !migrating && previous.checkedAt && now - previous.checkedAt < cooldown) {
            results.push({ channel, ...previous }); continue;
          }
          let progress = { ...previous, checkedAt: now };
          let pending = previous.pending ? { ...previous.pending } : null;
          try {
            for (let page = 0; page < TELEGRAM_CATCHUP_PAGES; page++) {
              const before = pending?.before || "";
              const messages = validateTelegramPage(await this.fetchTelegramChannel(channel, before), channel, before);
              if (!pending) {
                const newest = messages.at(-1).id;
                pending = { baseId: rematching ? "" : previous.cursorId || "", baseAt: rematching ? now - TELEGRAM_MATCH_LOOKBACK_MS : previous.cursorId ? 0 : previous.lastSuccessAt || 0,
                  targetId: previous.cursorId && BigInt(previous.cursorId) > BigInt(newest) ? previous.cursorId : newest,
                  before: "", startedAt: now, observed: 0, matched: 0, matchVersion: TELEGRAM_MATCH_VERSION, rematching };
              }
              let matched = 0;
              for (const post of messages) {
                if (BigInt(post.id) > BigInt(pending.targetId) || (before && pending.baseId && BigInt(post.id) <= BigInt(pending.baseId))) continue;
                const id = "telegram-" + (await sha256Hex(channel.toLowerCase() + ":" + post.id)).slice(0, 32);
                if (!post.text) { currentIds.add(id); continue; }
                const matches = matchTelegramCoins(post.text, catalog);
                if (force) audit.push({ id, sourceUrl: post.sourceUrl, createdAt: post.createdAt,
                  title: telegramIssueTitle(post.text), assets: [...matches],
                  tokens: [...new Set(post.text.match(/(?<![\p{L}\p{N}_])[$#]?[A-Z0-9]{2,20}(?![\p{L}\p{N}_])/gu) || [])].slice(0, 40) });
                if (matches.size) matched++;
                const imported = matches.size ? await this.makeTelegramIssuePost(post, id) : null;
                currentIds.add(id);
                for (const asset of matches) {
                  if (!grouped.has(asset)) grouped.set(asset, []);
                  grouped.get(asset).push(imported);
                }
              }
              pending.observed += messages.length; pending.matched += matched;
              const reached = pending.baseId ? BigInt(messages[0].id) <= BigInt(pending.baseId)
                : !pending.baseAt || messages.some(post => post.createdAt <= pending.baseAt);
              if (reached) {
                progress = { checkedAt: now, lastSuccessAt: now, cursorId: pending.targetId,
                  observed: pending.observed, matched: pending.matched, error: "", failures: 0,
                  pollSoon: Boolean(previous.pending) || pending.matchVersion !== TELEGRAM_MATCH_VERSION,
                  pending: null, textVersion: 1, matchVersion: pending.matchVersion || previous.matchVersion || 0 };
                break;
              }
              // Save only an exclusive older-page boundary; the committed high-water mark stays put.
              pending.before = messages[0].id;
              progress = { ...previous, checkedAt: now, error: "", failures: 0, pollSoon: false, pending: { ...pending }, textVersion: 1 };
            }
          } catch (error) {
            const detail = /^telegram_(?:feed_http_\d{3}|feed_content_type|feed_too_large|preview_empty|preview_invalid|preview_overflow)$/.test(error?.message || "")
              ? error.message : ["TimeoutError", "TypeError", "ReferenceError"].includes(error?.name) ? error.name : "parse_or_transport_error";
            progress = { ...progress, checkedAt: now, error: "telegram_source_delayed", detail, failures: (previous.failures || 0) + 1 };
          }
          nextStatus[channel] = progress;
          results.push({ channel, ...nextStatus[channel] });
        }
      };
      await Promise.all([runner(), runner(), runner()]);
      await this.mergeAutomaticCoinIssues("telegram", grouped, currentIds);
      // A crash or failed issue write must replay the page, never commit a cursor past missing content.
      await this.state.storage.put(TELEGRAM_STATUS_KEY, nextStatus);
      try { await this.cleanupTelegramBodies(); } catch (_error) { console.error("telegram_body_cleanup_delayed"); }
      return { ok: results.every(item => !item.error && !item.pending && !item.pollSoon), channels: results,
        ...(force ? { matchingAudit: await this.auditTelegramAssociations(audit, catalog) } : {}) };
    })().finally(() => { this.telegramRefreshPromise = null; });
    return this.telegramRefreshPromise;
  }

  async repairTelegramMatching() {
    if (this.telegramMatchRepairPromise) return this.telegramMatchRepairPromise;
    if (this.telegramRefreshPromise) return this.telegramRefreshPromise.then(() => this.repairTelegramMatching());
    this.telegramMatchRepairPromise = (async () => {
      const old = await this.state.storage.get(TELEGRAM_MATCH_REPAIR_KEY);
      if (old?.version === TELEGRAM_MATCH_VERSION && old.complete) return old;
      const market = await this.readMarketData();
      if (!market) return { complete: false, error: "market_data_not_ready" };
      await this.ensureCoinAutomaticCatalog();
      const previous = old?.version === TELEGRAM_MATCH_VERSION ? old : {};
      const ids = this.coinContentSql().exec("SELECT DISTINCT id FROM coin_content_entries WHERE source = 'telegram' AND id > ? ORDER BY id LIMIT 40", previous.after || "").toArray();
      const catalog = this.coinContentCatalog(market), grouped = new Map(), currentIds = new Set();
      let unavailable = 0;
      for (const { id } of ids) {
        const row = this.coinContentSql().exec("SELECT asset, post_json FROM coin_content_entries WHERE source = 'telegram' AND id = ? LIMIT 1", id).toArray()[0];
        const post = JSON.parse(row.post_json), source = telegramSourceParts(post.sourceUrl);
        const full = source && await this.readCoinIssueBody(post, row.asset);
        // An unavailable body cannot justify removing an existing association.
        if (!full || !post.fullText || !post.bodyKey) { unavailable++; continue; }
        const matches = matchTelegramCoins(full.body, catalog);
        currentIds.add(id);
        for (const asset of matches) {
          if (!grouped.has(asset)) grouped.set(asset, []);
          grouped.get(asset).push(post);
        }
      }
      const merged = await this.mergeAutomaticCoinIssues("telegram", grouped, currentIds);
      const result = { version: TELEGRAM_MATCH_VERSION, checkedAt: Date.now(), after: ids.at(-1)?.id || previous.after || "",
        complete: ids.length < 40, scanned: (previous.scanned || 0) + ids.length,
        changedAssets: (previous.changedAssets || 0) + merged.changedAssets,
        bodyUnavailable: (previous.bodyUnavailable || 0) + unavailable };
      await this.state.storage.put(TELEGRAM_MATCH_REPAIR_KEY, result);
      return result;
    })().finally(() => { this.telegramMatchRepairPromise = null; });
    return this.telegramMatchRepairPromise;
  }

  async auditTelegramAssociations(posts, catalog) {
    const missing = [], unexpected = [], suppressed = [], retained = [], known = new Map();
    for (const post of posts) {
      const actual = this.coinContentSql().exec("SELECT asset FROM coin_content_entries WHERE source = 'telegram' AND id = ?", post.id).toArray().map(row => row.asset);
      for (const asset of actual) if (!post.assets.includes(asset)) unexpected.push({ sourceUrl: post.sourceUrl, asset });
      for (const asset of post.assets) {
        if (actual.includes(asset)) continue;
        if (!known.has(asset)) known.set(asset, {
          hidden: new Set(await this.state.storage.get(COIN_ISSUES_PREFIX + "hidden:" + asset) || []),
          rows: this.coinContentSql().exec("SELECT id, created_at FROM coin_content_entries WHERE asset = ? AND source = 'telegram' ORDER BY created_at DESC, id ASC", asset).toArray(),
        });
        const { hidden, rows } = known.get(asset), item = { sourceUrl: post.sourceUrl, asset };
        if (hidden.has(post.id)) suppressed.push(item);
        else if (rows.length >= COIN_TELEGRAM_LIMIT && rows.every(row => row.created_at > post.createdAt
          || row.created_at === post.createdAt && row.id.localeCompare(post.id) < 0)) retained.push(item);
        else missing.push(item);
      }
    }
    return { posts: posts.length, matchedPosts: posts.filter(post => post.assets.length).length,
      assets: new Set(posts.flatMap(post => post.assets)).size, missing, unexpected, suppressed, retained,
      symbols: Object.fromEntries([...catalog.symbols].map(([symbol, assets]) => [symbol, [...assets]])), recent: posts };
  }

  async readCoinIssuesForBackup() {
    const records = {};
    let startAfter;
    for (let page = 0; page < 100; page++) {
      const batch = await this.state.storage.list({ prefix: COIN_ISSUES_PREFIX, limit: 1000, ...(startAfter ? { startAfter } : {}) });
      for (const [key, value] of batch) records[key] = value;
      if (batch.size < 1000) return records;
      startAfter = [...batch.keys()].at(-1);
    }
    throw new Error("coin_issue_backup_too_large");
  }

  async getBoardWriteClaims(request) {
    const access = await this.getBoardAccessClaims(request);
    if (access.response || access.claims.role === "admin" || access.claims.boardWriteApproved === true) return access;
    return { claims: access.claims, response: jsonResponse({ error: "board_write_approval_required" }, 403, this.env) };
  }

  async requireAdminAuth(request, body = null) {
    const password = String(body?.adminPassword || body?.password || "");
    if (password) return this.checkAdminPassword(request, password);
    const claims = await this.getActiveSessionClaims(request);
    if (claims?.role === "admin") return null;
    return jsonResponse({ error: password ? "invalid_password" : "admin_required" }, 401, this.env);
  }

  async checkAdminPassword(request, password) {
    const attemptKey = await getLoginAttemptKey(getForwardedLoginClientIp(request));
    const valid = await isAdminPassword(password, this.env);
    const result = await this.state.storage.transaction(async (storage) => {
      const now = Date.now();
      let record = normalizeLoginAttemptRecord(await storage.get(attemptKey));
      if (record.lockedUntil > now) return record;
      if (record.lockedUntil) record = normalizeLoginAttemptRecord(null);
      if (valid) {
        await storage.delete(attemptKey);
        return null;
      }
      const failures = Math.min(LOGIN_FAILURE_LIMIT, record.failures + 1);
      const next = { failures, lockedUntil: failures >= LOGIN_FAILURE_LIMIT ? now + LOGIN_LOCK_MS : 0, updatedAt: now };
      await storage.put(attemptKey, next);
      return next;
    });
    if (!result) return null;
    if (result.lockedUntil > Date.now()) return loginLockedResponse(result, this.env);
    return jsonResponse({ error: "invalid_password", remainingAttempts: LOGIN_FAILURE_LIMIT - result.failures }, 401, this.env);
  }

  async handleLogoutRequest(request) {
    const now = Date.now();
    const tokens = new Set([getBearerToken(request), getCookie(request, COOKIE_NAME), getCookie(request, PARTITIONED_COOKIE_NAME)].filter(Boolean));
    for (const token of tokens) {
      const claims = await getSessionClaims(token, this.env);
      if (claims) {
        // Refreshes retain the nonce, invalidating older copies on logout as well.
        await this.state.storage.put(`${REVOKED_SESSION_KEY_PREFIX}${claims.nonce}`, Math.max(claims.expiresAt, now + (SESSION_TTL_SECONDS + 60) * 1000));
        await this.state.storage.delete(`${SESSION_EXTENSION_KEY_PREFIX}${claims.nonce}`);
      }
    }
    const records = await this.state.storage.list({ prefix: REVOKED_SESSION_KEY_PREFIX });
    for (const [key, expiresAt] of records) {
      if (Number(expiresAt) <= now) await this.state.storage.delete(key);
    }
    return handleLogout(this.env);
  }

  async handleSessionRequest(request) {
    const claims = await this.getActiveSessionClaims(request);
    if (!claims) return jsonResponse({ error: "auth_required" }, 401, this.env);
    const key = `${SESSION_EXTENSION_KEY_PREFIX}${claims.nonce}`;
    const stored = await this.state.storage.get(key);
    const extensionCount = Math.min(SESSION_EXTENSION_MAX, Math.max(0, Math.floor(Number(stored?.count) || 0)));
    const storedExpiresAt = Math.max(0, Math.floor(Number(stored?.expiresAt) || 0));
    const expiresAt = Math.max(claims.expiresAt, storedExpiresAt);
    const token = expiresAt > claims.expiresAt
      ? await createSessionToken(this.env, claims, expiresAt)
      : claims.token;
    const maxAgeSeconds = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
    const headers = new Headers(jsonResponse({ ok: true }, 200, this.env).headers);
    appendSessionCookies(headers, token, maxAgeSeconds);
    return new Response(JSON.stringify(sessionPayload(token, claims, extensionCount)), { status: 200, headers });
  }

  async handleSessionExtendRequest(request) {
    const claims = await this.getActiveSessionClaims(request);
    if (!claims) return jsonResponse({ error: "auth_required" }, 401, this.env);
    const key = `${SESSION_EXTENSION_KEY_PREFIX}${claims.nonce}`;
    const result = await this.state.storage.transaction(async (storage) => {
      const now = Date.now();
      const stored = (await storage.get(key)) || {};
      const count = Math.min(SESSION_EXTENSION_MAX, Math.max(0, Math.floor(Number(stored.count) || 0)));
      const storedExpiresAt = Math.max(0, Math.floor(Number(stored.expiresAt) || 0));
      const sourceExpiresAt = Math.max(0, Math.floor(Number(stored.sourceExpiresAt) || 0));

      // A retried request made with the same pre-extension token returns the
      // existing result without consuming another extension.
      if (sourceExpiresAt === claims.expiresAt && storedExpiresAt > claims.expiresAt) {
        return { count, expiresAt: storedExpiresAt };
      }
      if (count >= SESSION_EXTENSION_MAX) {
        return { error: "session_extension_limit", count, expiresAt: Math.max(claims.expiresAt, storedExpiresAt) };
      }

      const expiresAt = now + SESSION_TTL_SECONDS * 1000;
      const next = {
        count: count + 1,
        expiresAt,
        sourceExpiresAt: claims.expiresAt,
        updatedAt: now,
      };
      await storage.put(key, next);
      return next;
    });

    if (result.error) {
      return jsonResponse({
        error: result.error,
        extensionCount: result.count,
        extensionsRemaining: 0,
        expiresAt: result.expiresAt,
      }, 429, this.env);
    }

    const token = await createSessionToken(this.env, claims, result.expiresAt);
    const maxAgeSeconds = Math.max(1, Math.ceil((result.expiresAt - Date.now()) / 1000));
    const headers = new Headers(jsonResponse({ ok: true }, 200, this.env).headers);
    appendSessionCookies(headers, token, maxAgeSeconds);
    return new Response(JSON.stringify(sessionPayload(token, claims, result.count)), { status: 200, headers });
  }

  async readPosts(storage = this.state.storage) {
    const stored = await storage.get(BOARD_POSTS_KEY);
    if (!Array.isArray(stored)) return [];
    return stored
      .map((post) => normalizeBoardPost(post))
      .filter(Boolean)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, BOARD_MAX_POSTS);
  }

  async writePosts(posts, storage = this.state.storage) {
    const normalized = (Array.isArray(posts) ? posts : [])
      .map((post) => normalizeBoardPost(post))
      .filter(Boolean)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, BOARD_MAX_POSTS);
    await storage.put(BOARD_POSTS_KEY, normalized);
    return normalized;
  }

  async createPostWithDailyLimit(post, claims) {
    // Commit the post and quota together so concurrent requests and deletions cannot reset the limit.
    return this.state.storage.transaction(async (storage) => {
      const now = Date.now();
      const day = new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const dayStart = Date.parse(`${day}T00:00:00+09:00`);
      const posts = await this.readPosts(storage);
      if (claims.role === "member") {
        const member = (await this.readMembers(storage)).find((item) => item.id === claims.subject);
        if (!member || member.status !== "active" || member.authVersion !== claims.authVersion) {
          return { error: "auth_required", status: 401 };
        }
        if (!member.boardReadApproved || !member.boardWriteApproved) {
          return { error: "board_write_approval_required", status: 403 };
        }
        const key = `${BOARD_DAILY_POST_KEY_PREFIX}${claims.subject}`;
        const usage = await storage.get(key);
        const existingCount = posts.filter((item) => item.authorMemberId === claims.subject
          && item.createdAt >= dayStart && item.createdAt < dayStart + 24 * 60 * 60 * 1000).length;
        const count = Math.max(existingCount, usage?.day === day ? Number(usage.count) || 0 : 0);
        if (count >= BOARD_DAILY_POST_LIMIT) {
          await storage.put(key, { day, count });
          return {
            error: "board_daily_post_limit",
            status: 429,
            limit: BOARD_DAILY_POST_LIMIT,
            resetsAt: dayStart + 24 * 60 * 60 * 1000,
          };
        }
        await storage.put(key, { day, count: count + 1 });
      }
      post.createdAt = now;
      posts.unshift(post);
      return { posts: await this.writePosts(posts, storage), post };
    });
  }

  async readCategories() {
    const stored = await this.state.storage.get(BOARD_CATEGORIES_KEY);
    return normalizeBoardCategories(stored);
  }

  async writeCategories(categories) {
    const normalized = normalizeBoardCategories(categories);
    await this.state.storage.put(BOARD_CATEGORIES_KEY, normalized);
    return normalized;
  }

  async readScreenSettingsRecord() {
    const stored = await this.state.storage.get(SCREEN_SETTINGS_KEY);
    return {
      exists: Boolean(stored && typeof stored === "object"),
      settings: normalizeScreenSettings(stored),
    };
  }

  async writeScreenSettings(settings) {
    const normalized = normalizeScreenSettings(settings);
    await this.state.storage.put(SCREEN_SETTINGS_KEY, normalized);
    return normalized;
  }

  async handleAuditAdjustments(request, url) {
    if (request.method === "GET") {
      const reportId = url.searchParams.get("reportId");
      if (!/^upbit_asset_report_\d{6}$/.test(reportId || "")) return jsonResponse({ error: "invalid_audit_report" }, 400, this.env);
      const prefix = `${AUDIT_ADJUSTMENT_PREFIX}${reportId}:`;
      const records = await this.state.storage.list({ prefix });
      return jsonResponse({ reportId, adjustments: Object.fromEntries([...records].map(([key, record]) => [key.slice(prefix.length), record])) }, 200, this.env);
    }
    if (request.method !== "PUT") return jsonResponse({ error: "method_not_allowed" }, 405, this.env);
    const body = await parseJsonBody(request);
    const denied = await this.requireAdminAuth(request, body);
    if (denied) return denied;
    const { reportId, symbol, expectedRevision } = body || {};
    const ledger = auditAdjustmentQuantity(body?.ledgerQuantity), blockchain = auditAdjustmentQuantity(body?.blockchainQuantity);
    if (typeof reportId !== "string" || !/^upbit_asset_report_\d{6}$/.test(reportId) || typeof symbol !== "string" || !/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(symbol)
      || typeof expectedRevision !== "string" || !/^(?:[0-9a-f-]{36})?$/.test(expectedRevision)
      || ledger === undefined || blockchain === undefined) return jsonResponse({ error: "invalid_audit_adjustment" }, 400, this.env);
    const market = await this.readMarketData();
    const reports = [...(market?.upbitAuditReports || []), market?.upbitAudit];
    const report = reports.find(item => item?.reportId === reportId);
    const rows = report?.rows?.filter(row => row[1] === symbol) || [];
    if (rows.length !== 1) return jsonResponse({ error: "audit_asset_not_found" }, 404, this.env);
    const ledgerQuantity = ledger === auditAdjustmentQuantity(String(rows[0][2])) ? null : ledger;
    const blockchainQuantity = blockchain === auditAdjustmentQuantity(String(rows[0][3])) ? null : blockchain;
    const activeReport = reports.filter(item => Array.isArray(item?.rows) && item.rows.length && Date.parse(item.referenceAt) > 0 && Date.parse(item.referenceAt) <= Date.now() + 60000)
      .sort((a, b) => Date.parse(b.referenceAt) - Date.parse(a.referenceAt))[0];
    const key = `${AUDIT_ADJUSTMENT_PREFIX}${reportId}:${symbol}`;
    const result = await this.state.storage.transaction(async storage => {
      const before = await storage.get(key);
      const identical = before && before.ledgerQuantity === ledgerQuantity && before.blockchainQuantity === blockchainQuantity;
      if ((before?.revision || "") !== expectedRevision && !identical) return { error: "audit_adjustment_conflict" };
      if (identical) return { adjustment: before };
      // Keep a revision tombstone after reset so stale editors cannot resurrect removed values.
      const adjustment = { ledgerQuantity, blockchainQuantity, updatedAt: Date.now(), revision: crypto.randomUUID() };
      await storage.put(key, adjustment);
      if (activeReport?.reportId === reportId && (before?.blockchainQuantity ?? null) !== blockchainQuantity) {
        const config = await storage.get("chain-alert-config-v1");
        if (config) await storage.put("chain-alert-config-v1", { ...config, exposureRevision: crypto.randomUUID() });
      }
      return { adjustment };
    });
    return jsonResponse({ ...result, reportId, symbol }, result.error ? 409 : 200, this.env);
  }

  async readAdminLogs() {
    const stored = await this.state.storage.get(BOARD_ADMIN_LOGS_KEY);
    return publicBoardAdminLogs(stored);
  }

  async writeAdminLogs(logs) {
    const normalized = publicBoardAdminLogs(logs);
    await this.state.storage.put(BOARD_ADMIN_LOGS_KEY, normalized);
    return normalized;
  }

  async addAdminLog(log) {
    const normalized = normalizeBoardAdminLog(log, {
      id: `log-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: Date.now(),
    });
    if (!normalized) return this.readAdminLogs();
    const logs = await this.readAdminLogs();
    logs.unshift(normalized);
    return this.writeAdminLogs(logs);
  }

  async tryAddAdminLog(log) {
    try {
      return await this.addAdminLog(log);
    } catch (error) {
      console.error("board_admin_log_failed", error);
      return this.readAdminLogs();
    }
  }

  async readUsageStats() {
    return normalizeUsageStats(await this.state.storage.get(USAGE_STATS_KEY));
  }

  async writeUsageStats(stats) {
    const normalized = normalizeUsageStats(stats);
    await this.state.storage.put(USAGE_STATS_KEY, normalized);
    return normalized;
  }

  async readNewsStore() {
    const stored = await this.state.storage.get(NEWS_STORE_KEY);
    const rawItems = Array.isArray(stored)
      ? stored
      : (Array.isArray(stored?.items) ? stored.items : []);
    const normalized = {
      fetchedAt: Math.max(0, Math.floor(Number(stored?.fetchedAt) || 0)),
      seededAt: Math.max(0, Math.floor(Number(stored?.seededAt) || 0)),
      items: sortNewsItems(rawItems).slice(0, getNewsStoreLimit(this.env)),
    };
    if (rawItems.some((item) => item && typeof item === "object" && Object.prototype.hasOwnProperty.call(item, "content"))) {
      await this.state.storage.put(NEWS_STORE_KEY, normalized);
    }
    return normalized;
  }

  async writeNewsStore(store) {
    const normalized = {
      fetchedAt: Math.max(0, Math.floor(Number(store?.fetchedAt) || Date.now())),
      seededAt: Math.max(0, Math.floor(Number(store?.seededAt) || 0)),
      items: sortNewsItems(store?.items || []).slice(0, getNewsStoreLimit(this.env)),
    };
    await this.state.storage.put(NEWS_STORE_KEY, normalized);
    return normalized;
  }

  async readMarketData() {
    if (this.marketReadPromise) return this.marketReadPromise;
    const operation = this.readMarketDataSnapshot();
    this.marketReadPromise = operation;
    try { return await operation; }
    finally { if (this.marketReadPromise === operation) this.marketReadPromise = null; }
  }

  async readMarketDataSnapshot() {
    const noticeCatalogBeforeRead = this.noticeSpotCatalog;
    const metadata = await this.state.storage.get(MARKET_DATA_KEY);
    if (metadata && this.marketSnapshotCache?.version === `${metadata.revision || ""}:${metadata.generatedAt}:${metadata.updatedAt}:${metadata.bytes}:${metadata.chunkCount}`) {
      return this.marketSnapshotCache.payload;
    }
    let version;
    const serialized = await this.state.storage.transaction(async storage => {
      const meta = await storage.get(MARKET_DATA_KEY);
      if (!meta || !Number.isFinite(Number(meta.chunkCount))) return null;
      const chunkCount = Math.max(0, Math.floor(Number(meta.chunkCount) || 0));
      if (!chunkCount) return null;
      version = `${meta.revision || ""}:${meta.generatedAt}:${meta.updatedAt}:${meta.bytes}:${meta.chunkCount}`;
      const chunks = [];
      for (let index = 0; index < chunkCount; index += 1) {
        const chunk = await storage.get(`${MARKET_DATA_CHUNK_PREFIX}${index}`);
        if (typeof chunk !== "string") return null;
        chunks.push(chunk);
      }
      return chunks.join("");
    });
    if (!serialized) return null;
    try {
      const payload = normalizeMarketDataPayload(JSON.parse(serialized));
      if (payload) {
        this.marketSnapshotCache = { version, payload };
        if (this.noticeSpotCatalog === noticeCatalogBeforeRead || Number(payload.generatedAt) > Number(this.noticeSpotCatalog?.generatedAt || 0)) this.updateNoticeSpotIndex(payload);
      }
      return payload;
    } catch (_error) {
      return null;
    }
  }

  async readExchangeHistory() {
    return normalizeExchangeHistoryRecord(await this.state.storage.get(EXCHANGE_HISTORY_KEY));
  }

  async recordExchangeHistory(payload) {
    const generatedAt = Math.max(0, Math.floor(Number(payload?.generatedAt) || 0));
    if (!generatedAt) return;
    const history = await this.readExchangeHistory();
    let changed = false;

    for (const exchange of EXCHANGE_HISTORY_IDS) {
      const record = history.exchanges[exchange];
      if (generatedAt <= record.latestGeneratedAt) continue;
      const stats = payload?.stats?.[exchange] || {};
      const afterTotal = Math.max(0, Math.floor(Number(stats.total) || 0));
      const afterWithCap = Math.max(0, Math.floor(Number(stats.withCap) || 0));
      const exchangeChanges = payload?.changes?.[exchange] || {};
      const added = Array.isArray(exchangeChanges.added) ? exchangeChanges.added : [];
      const removed = Array.isArray(exchangeChanges.removed) ? exchangeChanges.removed : [];
      const beforeTotal = Math.max(0, afterTotal - added.length + removed.length);
      const beforeWithCap = record.latestGeneratedAt > 0 ? record.withCap : afterWithCap;
      const batch = [];

      for (const [type, items] of [["listed", added], ["delisted", removed]]) {
        // The first observed list is a baseline, not a mass listing event.
        if (["robinhood", "bybit", "bitget", "gateio"].includes(exchange) && record.total === 0 && !record.events.length) continue;
        for (const item of items) {
          const symbol = String(item?.symbol || "").trim();
          const pair = String(item?.pair || "").trim();
          if (!symbol && !pair) continue;
          batch.push(normalizeExchangeHistoryEvent({
            id: `${generatedAt}:${exchange}:${type}:${pair || symbol}`,
            type,
            detectedAt: generatedAt,
            symbol,
            pair,
            name: item?.name,
            marketCapUsd: item?.sortCapUsd,
            beforeTotal,
            afterTotal,
            beforeWithCap,
            afterWithCap,
          }));
        }
      }

      record.latestGeneratedAt = generatedAt;
      record.total = afterTotal;
      record.withCap = afterWithCap;
      if (batch.length) {
        const seen = new Set(record.events.map((event) => event.id));
        record.events = [...batch.filter((event) => event && !seen.has(event.id)), ...record.events]
          .slice(0, EXCHANGE_HISTORY_MAX_EVENTS);
      }
      changed = true;
    }

    if (changed) {
      history.updatedAt = Date.now();
      await this.state.storage.put(EXCHANGE_HISTORY_KEY, history);
    }
  }

  async handleExchangeHistoryRequest(url = new URL("https://local/api/exchange-history")) {
    const exchange = String(url.searchParams.get("exchange") || "").trim().toLowerCase();
    if (!EXCHANGE_HISTORY_IDS.includes(exchange)) {
      return jsonResponse({ error: "invalid_exchange" }, 400, this.env);
    }
    const limit = Math.min(500, Math.max(1, Math.floor(Number(url.searchParams.get("limit")) || 200)));
    const history = await this.readExchangeHistory();
    const record = history.exchanges[exchange];
    return jsonResponse({
      exchange,
      updatedAt: history.updatedAt,
      latestGeneratedAt: record.latestGeneratedAt,
      total: record.total,
      withCap: record.withCap,
      storedCount: record.events.length,
      events: record.events.slice(0, limit),
    }, 200, this.env);
  }

  async writeMarketData(request) {
    const text = await request.text();
    const bytes = new TextEncoder().encode(text).byteLength;
    if (!bytes || bytes > MARKET_DATA_MAX_BYTES) {
      return jsonResponse({ error: "market_data_too_large" }, 413, this.env);
    }
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch (_error) {
      return jsonResponse({ error: "invalid_market_data_json" }, 400, this.env);
    }
    const normalized = normalizeMarketDataPayload(payload);
    if (!normalized) return jsonResponse({ error: "invalid_market_data" }, 400, this.env);

    const serialized = JSON.stringify(normalized);
    const chunkCount = Math.max(1, Math.ceil(serialized.length / MARKET_DATA_CHUNK_CHARS));
    const generatedAt = Math.max(0, Math.floor(Number(normalized.generatedAt) || 0));
    const serializedBytes = new TextEncoder().encode(serialized).byteLength;
    const published = await this.state.storage.transaction(async storage => {
      const previousMeta = await storage.get(MARKET_DATA_KEY);
      if (Number(previousMeta?.generatedAt) > generatedAt) return false;
      const previousChunkCount = Math.max(0, Math.floor(Number(previousMeta?.chunkCount) || 0));
      for (let index = 0; index < chunkCount; index += 1) {
        const start = index * MARKET_DATA_CHUNK_CHARS;
        await storage.put(`${MARKET_DATA_CHUNK_PREFIX}${index}`, serialized.slice(start, start + MARKET_DATA_CHUNK_CHARS));
      }
      if (previousChunkCount > chunkCount) {
        const staleKeys = [];
        for (let index = chunkCount; index < previousChunkCount; index += 1) staleKeys.push(`${MARKET_DATA_CHUNK_PREFIX}${index}`);
        await storage.delete(staleKeys);
      }
      await storage.put(MARKET_DATA_KEY, { generatedAt, updatedAt: Date.now(), bytes: serializedBytes, chunkCount, revision: crypto.randomUUID() });
      return true;
    });
    if (!published) return jsonResponse({ error: "stale_market_data" }, 409, this.env);
    this.updateNoticeSpotIndex(normalized);
    await this.recordExchangeHistory(normalized);
    return jsonResponse({
      ok: true,
      generatedAt: normalized.generatedAt || 0,
      bytes: serializedBytes,
      chunkCount,
    }, 200, this.env);
  }

  async handleMarketDataRequest(request, url = new URL(request.url), includePrivate = false) {
    const scope = includePrivate ? "" : url.searchParams.get("scope");
    const since = Math.max(0, Math.floor(Number(url.searchParams.get("since")) || 0));
    if (since > 0) {
      const meta = await this.state.storage.get(MARKET_DATA_KEY);
      const generatedAt = Math.max(0, Math.floor(Number(meta?.generatedAt) || 0));
      if (generatedAt > 0 && generatedAt === since) {
        return jsonResponse({
          notModified: true,
          generatedAt,
          updatedAt: Math.max(0, Math.floor(Number(meta?.updatedAt) || 0)),
          bytes: Math.max(0, Math.floor(Number(meta?.bytes) || 0)),
          ...(!includePrivate ? { comparisonBootstrap: await this.readComparisonBootstrap() } : {}),
        }, 200, this.env);
      }
    }
    const payload = await this.readMarketData();
    if (!payload) return jsonResponse({ error: "market_data_not_ready" }, 404, this.env);
    const sectionOnly = Number(url.searchParams.get("baseSince")) > 0 && Number(url.searchParams.get("baseSince")) === Number(payload.generatedAt);
    return jsonResponse(includePrivate ? payload : { ...marketDataForScope(payload, scope, sectionOnly),
      comparisonBootstrap: await this.readComparisonBootstrap() }, 200, this.env);
  }

  async handleCoinInfoRequest(url) {
    const symbol = String(url.searchParams.get("symbol") || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{1,30}$/.test(symbol)) return jsonResponse({ error: "invalid_coin_symbol" }, 400, this.env);
    const payload = await this.readMarketData();
    if (!payload) return jsonResponse({ error: "market_data_not_ready" }, 404, this.env);
    return jsonResponse({ symbol, generatedAt: payload.generatedAt, info: payload.coinInfo?.[symbol] || null }, 200, this.env);
  }

  async handleRefreshHistoryRequest(request) {
    if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, this.env);
    const body = await parseJsonBody(request);
    const password = typeof body?.adminPassword === "string" ? body.adminPassword : "";
    if (!password) return jsonResponse({ error: "admin_password_required" }, 401, this.env);
    // A role, OTP login or previous admin verification never replaces this fresh check.
    const denied = await this.checkAdminPassword(request, password);
    if (denied) return denied;
    const payload = await this.readMarketData();
    if (!payload) return jsonResponse({ error: "market_data_not_ready" }, 404, this.env);
    return jsonResponse({ generatedAt: payload.generatedAt, refreshHealth: payload.refreshHealth || {}, listingAlertHealth: this.noticeCatalogHealth(),
      comparisonHealth: await this.state.storage.get("comparison-health-v1") || null }, 200, this.env);
  }

  async writeComparisonHealth(request) {
    const body = await parseJsonBody(request);
    const sourceChecks = body?.sourceChecks || {};
    const listingIdentityReview = body?.listingIdentityReview || [];
    const states = new Set(["ok", "domestic", "delayed", "identity", "no_market", "fx"]);
    const boards = new Set(["upbit", "bithumb", "binance", "coinbase", ...Object.keys(ADDITIONAL_SPOT_SOURCES)]);
    if (!Array.isArray(body?.rows) || !body.rows.length || body.rows.length > 1200
      || !body.rows.every(row => Array.isArray(row) && row.length === 4 && ["upbit", "bithumb"].includes(row[0])
        && /^[A-Z0-9]{1,40}$/.test(row[1]) && states.has(row[2]) && (row[3] === "" || boards.has(row[3])))
      || new Set(body.rows.map(row => `${row[0]}:${row[1]}`)).size !== body.rows.length
      || !Array.isArray(listingIdentityReview) || listingIdentityReview.length > 200
      || new TextEncoder().encode(JSON.stringify(listingIdentityReview)).byteLength > 12000
      || !listingIdentityReview.every(row => Array.isArray(row) && row.length === 6 && ['upbit', 'bithumb'].includes(row[0])
        && /^[A-Z0-9]{1,40}$/.test(row[1]) && ['binance', 'coinbase', 'robinhood', 'bybit', 'bitget', 'gateio'].includes(row[2])
        && [row[3], row[4]].every(name => typeof name === 'string' && /^[^\u0000-\u001f]{1,120}$/.test(name))
        && ['name_variant', 'unmatched_name'].includes(row[5]))
      || typeof sourceChecks !== "object" || Array.isArray(sourceChecks)
      || Object.entries(sourceChecks).some(([key, value]) => !["binance_futures", "coinbase_futures", "bybit_futures", "futures_listings", "news", "telegram", "l1fees", "l2fees", "market_snapshot", "defillama", "notice_catalog", "notice_market_caps"].includes(key) || typeof value !== "boolean")) {
      return jsonResponse({ error: "invalid_comparison_health" }, 400, this.env);
    }
    const checkedAt = Date.now();
    const counts = Object.fromEntries([...states].map(state => [state, body.rows.filter(row => row[2] === state).length]));
    const signature = await sha256Hex(JSON.stringify({ rows: body.rows.filter(row => !["ok", "domestic"].includes(row[2])).sort(), sourceChecks }));
    const reportId = typeof body.reportId === "string" && /^\d{1,20}:\d{1,6}$/.test(body.reportId) ? body.reportId : "";
    return this.state.storage.transaction(async storage => {
      const previous = await storage.get("comparison-health-v1");
      const respond = value => jsonResponse({ ok: true, alertVersion: 1, checkedAt: value.checkedAt, counts: value.counts,
        consecutive: value.consecutive, newAlerts: value.newAlerts || 0, activeAlerts: value.activeAlerts || 0,
        recoveredAlerts: value.recoveredAlerts || 0 }, 200, this.env);
      if (reportId && previous?.reportId === reportId) return respond(previous);
      const saved = await storage.get("comparison-alerts-v1") || [];
      const pending = new Map(saved.map(item => [item[0], item]));
      const priorRows = new Map((previous?.rows || []).map(row => [`${row[0]}:${row[1]}`, row[2]]));
      const next = [];
      let newAlerts = 0;
      const sources = Object.entries(sourceChecks).map(([key, ok]) => ["source", key, ok ? "ok" : "delayed", ""]);
      for (const row of [...body.rows, ...sources]) {
        const id = `${row[0]}:${row[1]}`;
        const prior = pending.get(id);
        const actionable = ["delayed", "identity", "fx"].includes(row[2])
          || (row[2] === "no_market" && (prior || ["ok", "domestic"].includes(priorRows.get(id))));
        if (!actionable) continue;
        // Independent per-coin streaks prevent one flapping market masking another.
        const continuous = prior && (prior[4] === true
          || (checkedAt >= prior[2] && checkedAt - Number(previous?.checkedAt || 0) <= 3600000));
        const item = continuous ? [...prior] : [id, checkedAt, checkedAt, 1, false];
        if (continuous && checkedAt - item[2] >= 10 * 60000) { item[2] = checkedAt; item[3]++; }
        if (!item[4] && item[3] >= 3 && checkedAt - item[1] >= 30 * 60000) { item[4] = true; newAlerts++; }
        next.push(item);
      }
      const ids = new Set(next.map(item => item[0]));
      const recoveredAlerts = saved.filter(item => item[4] && !ids.has(item[0])).length;
      const changed = signature !== previous?.signature;
      const events = [...(previous?.events || [])];
      if (changed || newAlerts || recoveredAlerts) events.unshift({ at: checkedAt, counts, sourceChecks, newAlerts, recoveredAlerts,
        kind: counts.delayed + counts.identity + counts.fx + counts.no_market || Object.values(sourceChecks).includes(false) ? "attention" : "recovered" });
      const payload = { checkedAt, counts, rows: body.rows, sourceChecks, listingIdentityReview, signature, events: events.slice(0, 100), reportId,
        newAlerts, recoveredAlerts, activeAlerts: next.filter(item => item[4]).length,
        consecutive: changed ? 1 : (previous?.consecutive || 0) + 1 };
      await storage.put("comparison-alerts-v1", next);
      await storage.put("comparison-health-v1", payload);
      return respond(payload);
    });
  }

  async handleLivePricesRequest() {
    const payload = await this.readMarketData();
    return jsonResponse(await fetchLivePricePayload(payload), 200, this.env);
  }

  async handleCoinbaseFuturesRequest() {
    const key = "coinbase-futures-v1";
    const now = Date.now();
    const stored = await this.state.storage.get(key);
    const respond = value => jsonResponse({ ...value, stale: !value?.observedAt || Date.now() - value.observedAt > 120000 },
      value?.rows?.length ? 200 : 503, this.env);
    if (stored && now - stored.checkedAt < (stored.error ? 15000 : 20000)) return respond(stored);
    if (!this.coinbaseFuturesPromise) {
      this.coinbaseFuturesPromise = (async () => {
        let payload;
        try {
          let catalog = await this.state.storage.get("coinbase-futures-catalog-v1");
          if (!catalog || now - catalog.fetchedAt > 3600000) {
            const instruments = normalizeCoinbaseFutureInstruments(await fetchJsonWithTimeout(`${COINBASE_FUTURES_API}get_instruments?currency=any&kind=future&expired=false`, 8000));
            let assets = [];
            try { assets = (await fetchJsonWithTimeout("https://api.coinbase.com/v2/currencies/crypto", 6000)).data || []; }
            catch (_error) { /* Missing identity must not stop official futures prices. */ }
            const byId = new Map((Array.isArray(assets) ? assets : []).filter(asset => asset.type === "crypto" && asset.asset_id && asset.name).map(asset => [asset.asset_id, asset]));
            for (const item of instruments) {
              const asset = byId.get(item.underlyingAssetId);
              item.underlyingName = asset ? String(asset.name).slice(0, 120) : "";
              item.underlyingIdentityVerified = Boolean(asset);
            }
            if (catalog?.instruments?.length >= 50 && instruments.length < catalog.instruments.length * 0.7) throw new Error("incomplete_coinbase_futures_catalog");
            catalog = { instruments, fetchedAt: Date.now() };
            await this.state.storage.put("coinbase-futures-catalog-v1", catalog);
          }
          const quotes = await fetchJsonWithTimeout(`${COINBASE_FUTURES_API}get_book_summary_by_currency?currency=USDC&kind=future`, 8000);
          if (quotes?.error || !Array.isArray(quotes?.result)) throw new Error("invalid_coinbase_futures_quotes");
          const byContract = new Map(quotes.result.map(row => [row.instrument_name, row]));
          const rows = catalog.instruments.map(item => {
            const quote = byContract.get(item.contractId);
            const at = Number(quote?.creation_timestamp);
            const valid = Number.isFinite(at) && at <= Date.now() + 5000 && Date.now() - at <= 120000;
            return { ...item, symbol: item.rawUnderlyingSymbol, pair: item.contractId, exchange: "coinbase",
              englishName: item.underlyingName || item.rawUnderlyingSymbol,
              contractType: "PERPETUAL", contractTypeLabel: "무기한", contractMarket: "Coinbase / Deribit",
              underlyingType: "crypto", quoteAsset: "USDC", marginAsset: "USDC", priceCurrency: "USDC", nativeCurrency: "USD",
              priceUsd: valid ? toPositiveNumber(quote?.last) : null, markPrice: valid ? toPositiveNumber(quote?.mark_price) : null,
              futuresQuoteAt: valid ? at : 0, futuresPriceBasis: "last", priceSource: "coinbase_deribit_last_trade" };
          });
          if (!rows.some(row => row.priceUsd !== null)) throw new Error("empty_coinbase_futures_prices");
          payload = { rows, observedAt: Date.now(), checkedAt: Date.now(), error: "" };
        } catch (_error) {
          payload = { ...(stored || { rows: [], observedAt: 0 }), checkedAt: Date.now(), error: "coinbase_futures_refresh_failed" };
        }
        await this.state.storage.put(key, payload);
        return payload;
      })().finally(() => { this.coinbaseFuturesPromise = null; });
    }
    return respond(await this.coinbaseFuturesPromise);
  }

  async handleKucoinSpotRequest() {
    return jsonResponse({ error: "feature_removed" }, 410, this.env);
  }

  async handleBithumbAuditRequest(url) {
    const coins = [...new Set((url.searchParams.get("coins") || "").split(","))];
    if (!coins.length || coins.length > 10 || coins.some(coin => !/^C\d{4,8}$/.test(coin))) return jsonResponse({ error: "invalid_bithumb_audit_coins" }, 400, this.env);
    const market = await this.readMarketData();
    const listed = new Map((market?.boards?.bithumb || []).filter(row => row.pair === `${row.symbol}/KRW`).map(row => [row.coinType, row]));
    if (coins.some(coin => !listed.has(coin))) return jsonResponse({ error: "unknown_bithumb_audit_coin" }, 400, this.env);
    this.bithumbAuditCache ||= new Map();
    for (const key of this.bithumbAuditCache.keys()) if (!listed.has(key)) this.bithumbAuditCache.delete(key);
    const now = Date.now();
    const values = await Promise.all(coins.map(async coinType => {
      const row = listed.get(coinType);
      const seed = market?.bithumbAudit?.source === "bithumb_internal_supply" && market.bithumbAudit.assets?.[row.symbol];
      let entry = this.bithumbAuditCache.get(coinType);
      if (!entry || entry.value.englishName !== row.englishName || entry.value.symbol !== row.symbol) {
        const previous = seed?.coinType === coinType && seed.englishName === row.englishName ? seed : {};
        entry = { value: { ...previous, symbol: row.symbol, coinType, englishName: row.englishName }, at: 0 };
        this.bithumbAuditCache.set(coinType, entry);
      }
      if (entry.pending) return entry.pending;
      if (now - entry.at < (entry.error ? 30000 : 60000)) return entry.value;
      entry.pending = (async () => {
        const tasks = [];
        if (entry.value.quantity == null || entry.value.quantityError || now - Number(entry.value.checkedAt || 0) * 1000 >= 60000) tasks.push((async () => {
          try {
            const value = parseBithumbInternalSupply(await fetchJsonWithTimeout(`https://gw.bithumb.com/exchange/v1/trade/accumulation/deposit/${coinType}-C0100`, 7000), coinType);
            if (value.sourceAt < Number(entry.value.sourceAt || 0)) throw new Error("bithumb_audit_clock_regressed");
            Object.assign(entry.value, value); delete entry.value.quantityError;
          } catch (_error) { entry.value.quantityError = true; }
        })());
        if (!entry.value.networks?.length || entry.value.networksError || now - Number(entry.value.networksCheckedAt || 0) * 1000 >= 300000) tasks.push((async () => {
          try {
            entry.value.networks = parseBithumbNetworks(await fetchJsonWithTimeout(`https://gw.bithumb.com/exchange/v1/coin-inout/info/${coinType}`, 7000), coinType, row.symbol);
            entry.value.networksCheckedAt = Math.floor(Date.now() / 1000); delete entry.value.networksError;
          } catch (_error) { entry.value.networksError = true; }
        })());
        await Promise.all(tasks);
        entry.at = Date.now(); entry.error = Boolean(entry.value.quantityError || entry.value.networksError);
        return entry.value;
      })().finally(() => { entry.pending = null; });
      return entry.pending;
    }));
    return jsonResponse({ source: "bithumb_internal_supply", checkedAt: Math.floor(Date.now() / 1000),
      assets: Object.fromEntries(values.map(value => [value.symbol, value])) }, 200, this.env);
  }

  async readComparisonFx() {
    const now = Date.now();
    const stored = await this.state.storage.get(COMPARISON_FX_KEY);
    if (stored && now >= stored.checkedAt && now - stored.checkedAt < (stored.refreshError ? 30000 : 60000)) return { ...stored, stale: !comparisonFxUsable(stored, now) };
    if (!this.comparisonFxRefreshPromise) {
      this.comparisonFxRefreshPromise = (async () => {
        let payload;
        // These are quote observations, not a USD peg or the domestic USDT price.
        for (const [url, normalize] of [[COMPARISON_FX_NAVER_URL, normalizeNaverComparisonFx],
          [COMPARISON_FX_YAHOO_URL, normalizeYahooComparisonFx], [COMPARISON_FX_URL, normalizeComparisonFx]]) {
          try {
            const candidate = normalize(await fetchJsonWithTimeout(url, 3000), Date.now());
            if (candidate.marketStatus === "open") { payload = candidate; break; }
            if (!payload || candidate.asOf > payload.asOf) payload = candidate;
          } catch (_error) { /* Invalid or unavailable sources cannot renew a quote clock. */ }
        }
        if (!payload) {
          payload = { ...(stored || { rate: null, asOf: 0, date: "", source: "currency-converter.live", frequency: "intraday" }),
            verifiedAt: stored?.verifiedAt ?? stored?.checkedAt ?? 0,
            checkedAt: Date.now(), stale: !comparisonFxUsable(stored), refreshError: true };
        }
        await this.state.storage.put(COMPARISON_FX_KEY, payload);
        return payload;
      })().finally(() => { this.comparisonFxRefreshPromise = null; });
    }
    if (comparisonFxUsable(stored, now) && typeof this.state.waitUntil === "function") {
      this.state.waitUntil(this.comparisonFxRefreshPromise);
      return { ...stored, stale: false, revalidating: true };
    }
    return this.comparisonFxRefreshPromise;
  }

  async readComparisonBootstrap() {
    const now = Date.now();
    const fx = await this.state.storage.get(COMPARISON_FX_KEY);
    if ((!fx || now - fx.checkedAt >= (fx.refreshError ? 30000 : 60000)) && typeof this.state.waitUntil === "function") {
      this.state.waitUntil(this.readComparisonFx());
    }
    const quotes = {};
    const direct = [];
    await Promise.all(["upbit", "bithumb", "binance", "coinbase", ...Object.keys(ADDITIONAL_SPOT_SOURCES)].map(async exchange => {
      const quote = await this.state.storage.get(`price-difference-quotes-v1:${exchange}`);
      if (exchange === "binance" && quote?.error && now - quote.checkedAt < 300000) direct.push(exchange);
      if (!quote?.observedAt || quote.observedAt > now + 5000 || now - quote.observedAt > 120000) return;
      const catalog = exchange === "coinbase" || Object.hasOwn(ADDITIONAL_SPOT_SOURCES, exchange)
        ? await this.state.storage.get(`price-difference-catalog-v4:${exchange}`) : null;
      quotes[exchange] = { exchange, prices: quote.prices, observedAt: quote.observedAt,
        ...(catalog && now - catalog.fetchedAt <= 86400000 ? { assets: catalog.assets, catalogAt: catalog.fetchedAt } : {}) };
    }));
    return { fx: comparisonFxUsable(fx, now) ? fx : null, quotes, direct };
  }

  async readComparisonCatalog(exchange, prices = {}) {
    const key = `price-difference-catalog-v4:${exchange}`;
    const now = Date.now();
    const stored = await this.state.storage.get(key);
    const legacyPartial = exchange === "okx" && stored?.source === "CoinPaprika unique assets / official listing"
      && Object.keys(stored.assets || {}).length === 1 && stored.assets.XDP;
    if (stored && now - stored.checkedAt < (stored.error || stored.partial || legacyPartial ? 300000 : 6 * 3600000)) {
      return now - stored.fetchedAt <= 86400000 ? stored : { ...stored, assets: {} };
    }
    const metadataOnly = !Object.keys(prices).length;
    if (metadataOnly && !["bybit", "bitget", "okx"].includes(exchange)) return { assets: {}, fetchedAt: 0, error: "spot_quotes_unavailable" };
    if (!this.comparisonCatalogPromises.has(exchange)) {
      const pending = (async () => {
        let payload;
        let partial = false;
        try {
          let assets;
          let sourceName;
          if (exchange === "coinbase") {
            assets = normalizeCoinbaseComparisonCatalog(await fetchJsonWithTimeout("https://api.exchange.coinbase.com/currencies", 8000), prices);
            sourceName = "Coinbase official currencies";
          } else if (exchange === "gateio") {
            const market = await this.readMarketData();
            const locals = new Map([...(market?.boards?.upbit || []), ...(market?.boards?.bithumb || [])].map(row => [row.symbol, row.englishName]));
            const source = await fetchJsonWithTimeout("https://api.gateio.ws/api/v4/spot/currencies", 8000);
            const keyName = name => String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
            const contracts = new Set((Array.isArray(source) ? source : []).filter(row => locals.has(row.currency)
              && keyName(locals.get(row.currency)) !== keyName(row.name)).map(row => row.currency));
            assets = normalizeGateComparisonCatalog(source, prices, contracts);
            sourceName = "Gate official currencies";
          } else {
            try {
              if (metadataOnly) throw new Error("quote_transport_unavailable");
              assets = normalizeComparisonCatalog(await fetchJsonWithTimeout(`https://api.coinpaprika.com/v1/exchanges/${ADDITIONAL_SPOT_SOURCES[exchange].catalog}/markets?quotes=USD`, 2500));
              sourceName = "CoinPaprika";
            } catch (_error) {
              if (!this.comparisonCoinsPromise) {
                this.comparisonCoinsPromise = fetchJsonWithTimeout("https://api.coinpaprika.com/v1/coins", 8000);
                this.comparisonCoinsPromise.catch(() => { this.comparisonCoinsPromise = null; });
                this.comparisonCoinsExpiresAt = now + 6 * 3600000;
              }
              let coins;
              try { coins = await this.comparisonCoinsPromise; }
              catch (error) {
                if (exchange !== "okx" || !toPositiveNumber(prices.XDP)) throw error;
                partial = true;
                coins = [];
              }
              // Identity candidates are not listing/price evidence. A browser must
              // independently receive a current official spot quote before using them.
              const market = metadataOnly ? await this.readMarketData() : null;
              const candidates = metadataOnly ? new Set([...(market?.boards?.upbit || []), ...(market?.boards?.bithumb || [])]
                .slice(0, 2000).map(row => String(row.symbol || "").toUpperCase())) : null;
              assets = normalizeUniqueCoinCatalog(coins, prices, exchange, candidates);
              sourceName = "CoinPaprika unique assets / official listing";
            }
          }
          if (exchange === "okx" && toPositiveNumber(prices.XDP)) assets.XDP = ["Doppler Finance", "okx-doppler-finance"];
          if (exchange === "okx" && Object.keys(assets).length === 1 && assets.XDP) partial = true;
          const retained = partial && stored?.fetchedAt > 0 && stored.fetchedAt <= now && now - stored.fetchedAt <= 86400000;
          if (retained) assets = { ...stored.assets, ...assets };
          payload = { assets, source: sourceName, fetchedAt: retained ? stored.fetchedAt : now,
            checkedAt: now, error: "", candidatesOnly: metadataOnly, ...(partial ? { partial: true } : {}) };
        } catch (error) {
          payload = { assets: now - Number(stored?.fetchedAt || 0) <= 86400000 ? stored?.assets || {} : {},
            fetchedAt: stored?.fetchedAt || 0, checkedAt: now, candidatesOnly: Boolean(stored?.candidatesOnly),
            error: "identity_catalog_refresh_failed", errorDetail: String(error?.message || "unknown_error").slice(0, 160) };
        }
        await this.state.storage.put(key, payload);
        return payload;
      })().finally(() => { this.comparisonCatalogPromises.delete(exchange); });
      this.comparisonCatalogPromises.set(exchange, pending);
    }
    return this.comparisonCatalogPromises.get(exchange);
  }

  async handleComparisonQuotesRequest(url) {
    const exchange = url.searchParams.get("exchange");
    const additional = Object.hasOwn(ADDITIONAL_SPOT_SOURCES, exchange);
    if (!additional && !["upbit", "bithumb", "binance", "coinbase"].includes(exchange)) return jsonResponse({ error: "invalid_exchange" }, 400, this.env);
    const key = `price-difference-quotes-v1:${exchange}`;
    const now = Date.now();
    const stored = await this.state.storage.get(key);
    const respond = async (value) => {
      if (this.comparisonCoinsExpiresAt && now > this.comparisonCoinsExpiresAt) this.comparisonCoinsPromise = null;
      const catalog = additional || exchange === "coinbase" ? await this.readComparisonCatalog(exchange, value?.prices || {}) : null;
      return jsonResponse({ ...value, ...(catalog ? { assets: catalog.assets, catalogAt: catalog.fetchedAt,
        identityCandidatesOnly: Boolean(catalog.candidatesOnly), identityPartial: catalog.partial === true, identitySource: catalog.source || "",
        identityError: catalog.error, identityErrorDetail: catalog.errorDetail || "" } : {}) }, Object.keys(value?.prices || {}).length ? 200 : 503, this.env);
    };
    if (stored && now - stored.checkedAt < (stored.error ? 15000 : 25000)) return respond(stored);
    let pending = this.comparisonQuotePromises.get(exchange);
    if (!pending) {
      pending = (async () => {
        let payload;
        try {
          const observedAt = Date.now();
          const prices = await fetchComparisonQuoteMap(exchange);
          if (!Object.keys(prices).length) throw new Error("empty_comparison_quotes");
          payload = { exchange, prices, observedAt, checkedAt: Date.now(), error: "" };
        } catch (error) {
          payload = { ...(stored || { exchange, prices: {}, observedAt: 0 }), checkedAt: Date.now(), error: "quote_refresh_failed", errorDetail: String(error?.message || "unknown_error").slice(0, 160) };
        }
        await this.state.storage.put(key, payload);
        return payload;
      })().finally(() => { this.comparisonQuotePromises.delete(exchange); });
      this.comparisonQuotePromises.set(exchange, pending);
    }
    // Recent quotes can render immediately while the shared refresh runs separately.
    if (stored?.observedAt && now - stored.observedAt < 120000 && typeof this.state.waitUntil === "function") {
      this.state.waitUntil(pending);
      return respond({ ...stored, revalidating: true });
    }
    return respond(await pending);
  }

  async handleComparisonFxRequest() {
    if (!this.comparisonFxPromise) {
      this.comparisonFxPromise = this.readComparisonFx().finally(() => { this.comparisonFxPromise = null; });
    }
    const payload = await this.comparisonFxPromise;
    return jsonResponse(payload, comparisonFxUsable(payload) ? 200 : 503, this.env);
  }

  async probeComparisonSource(exchange, testSymbol = "") {
    if (exchange === "upbit_listing_source") {
      if (this.upbitListingSourceRetryAt > Date.now()) return jsonResponse({
        error: "upbit_listing_source_unavailable", reason: "notice_http_429" }, 503, this.env);
      const cached = this.upbitListingSourceCache;
      if (cached && Date.now() - cached.checkedAt >= 0 && Date.now() - cached.checkedAt < (cached.incomplete ? 60000 : 300000))
        return jsonResponse(cached, 200, this.env);
      if (!this.upbitListingSourcePromise) {
        const activeSource = this.fastNotices.status().upbitPoll.source;
        const preferredHost = activeSource === "api_manager" ? "api-manager.upbit.com" : "pub-info.upbit.com";
        this.upbitListingSourcePromise = (async () => {
          const saved = cached || await this.state.storage.get(UPBIT_LISTING_BODY_CACHE_KEY).catch(() => null);
          const reusable = saved?.version === 1 && Array.isArray(saved.notices) && saved.notices.length <= 12
            && saved.checkedAt > 0 && saved.checkedAt <= Date.now() && Date.now() - saved.checkedAt < 30 * 86400000
            ? saved : null;
          // Reuse the original checkpoint only while it is still valid for the importer.
          // Never advance checkedAt or substitute an all-category page for a missing trade page.
          const feed = this.fastNotices.latestFeed;
          if (reusable && !reusable.incomplete && !reusable.fallbackError && reusable.notices.length
              && Date.now() - reusable.checkedAt < 12 * 60000 && feed?.at >= reusable.checkedAt
              && Date.now() - feed.at <= 20000 && feed.rows.length) {
            const latest = reusable.notices[0];
            const candidates = feed.rows.filter(row => /신규\s*거래\s*지원|마켓\s*디지털\s*자산\s*추가|마켓\s*오픈\s*이벤트/.test(row.title));
            if (candidates.some(row => String(row.id) === latest.id) && candidates.every(row =>
              reusable.notices.some(saved => saved.id === String(row.id) && saved.title === row.title
                && saved.revision === String(row.listed_at || row.first_listed_at || "")))) return reusable;
          }
          const market = await this.readMarketData(), knownIds = [];
          for (const entry of Object.values(market?.spotListings?.upbit || {})) {
            try {
              const url = new URL(entry.url), id = url.searchParams.get("id");
              if (["www.upbit.com", "upbit.com"].includes(url.hostname) && url.pathname === "/service_center/notice"
                && /^\d{1,20}$/.test(id || "")) knownIds.push(id);
            } catch { /* Only verified official notice URLs establish the checkpoint. */ }
          }
          const backgroundFetch = (url, options) => this.fastNotices.fetcher(url, options, "background");
          const value = await collectUpbitListingSource(backgroundFetch, reusable, {
            preferredHost, knownIds, liveFetcher: this.fastNotices.fetcher, latestFeed: () => this.fastNotices.latestFeed });
          this.upbitListingSourceCache = value;
          const bounded = { ...value, notices: [] };
          for (const notice of value.notices) {
            const candidate = { ...bounded, notices: [...bounded.notices, notice] };
            if (new TextEncoder().encode(JSON.stringify(candidate)).byteLength <= 96000) bounded.notices.push(notice);
          }
          bounded.incomplete ||= bounded.notices.length < value.notices.length;
          if (JSON.stringify(bounded.notices) !== JSON.stringify(reusable?.notices || [])) {
            await this.state.storage.put(UPBIT_LISTING_BODY_CACHE_KEY, bounded).catch(() => {});
          }
          return value;
        })().finally(() => { this.upbitListingSourcePromise = null; });
      }
      try { return jsonResponse(await this.upbitListingSourcePromise, 200, this.env); }
      catch (error) {
        if (error.retryMs) this.upbitListingSourceRetryAt = Date.now() + Math.max(30000, Math.min(3600000, error.retryMs));
        const reason = /^notice_(?:http_\d{3}|feed_invalid|feed_empty|details_unavailable|response_limit)$/.test(error?.message || "")
          ? error.message : /subrequest|too many/i.test(error?.message || "") ? "source_subrequest_limit"
            : /I\/O.*context|outside.*request/i.test(error?.message || "") ? "source_io_context"
              : error?.name === "TypeError" ? "source_type_error" : error?.name === "ReferenceError" ? "source_reference_error"
                : error?.name === "AbortError" || error?.name === "TimeoutError" ? "source_timeout" : "source_runtime";
        return jsonResponse({ error: "upbit_listing_source_unavailable", reason }, 503, this.env);
      }
    }
    if (exchange === "upbit_listings") {
      const market = await this.readMarketData();
      const names = market?.upbitAssetNames || {};
      const dates = market?.spotListings?.upbit || {};
      const active = Object.entries(names).filter(([symbol, item]) => item?.active
        && item.markets?.includes("BTC-" + symbol) && !item.markets?.includes("KRW-" + symbol));
      return jsonResponse({ generatedAt: market?.generatedAt, btcOnly: active.length,
        latest: Object.entries(dates).filter(([pair]) => pair.endsWith("/BTC")).sort((a, b) => b[1].date.localeCompare(a[1].date)).slice(0, 12)
          .map(([pair, entry]) => ({ pair, date: entry.date, active: active.some(([symbol]) => pair === symbol + "/BTC") })) }, 200, this.env);
    }
    if (exchange === "coin_detail") {
      const intro = await this.handleCoinInfoRequest(new URL("https://board-store/api/coin-info?symbol=BTC"));
      const { info } = await intro.json();
      const news = await this.readCoinContentPage("BTC:bitcoin", "news", 1);
      const introduction = Boolean(info?.sources?.bithumb?.description || info?.sources?.upbit?.mainnetFeature || info?.sources?.upbit?.assetName);
      const pageItems = news.records.filter(record => JSON.parse(record.summary_json)?.title).length;
      return jsonResponse({ introduction, totalNews: news.total, pageItems }, 200, this.env);
    }
    if (exchange === "notification_health" || exchange === "notification_test") {
      if (testSymbol && (exchange !== "notification_test" || !/^[A-Z0-9]{1,30}$/.test(testSymbol))) return jsonResponse({ error: "invalid_notification_test_symbol" }, 400, this.env);
      try {
        let diagnosticText = "";
        if (testSymbol) {
          const market = await this.readMarketData();
          if (market) this.updateNoticeSpotIndex(market);
          const now = Date.now();
          const parts = this.formatExchangeNotice({ kind: "upbit_krw_listing", symbols: [testSymbol],
            title: `${testSymbol} 원화 상장 알림 형식 확인용 가상 예시`, url: "https://www.upbit.com/service_center/notice", detectedAt: now }, now);
          diagnosticText = "[테스트 · 실제 상장 공지 아님]\n" + parts[0];
        }
        return jsonResponse({ implementation: 7, exchange, notificationHealthVersion: 1, listingTestVersion: 1,
          nativeDelivery: await nativeDeliveryHealth(this.state.storage),
          ...(testSymbol ? { testSymbol } : {}),
          ...await manageChainAlerts(this.state.storage, this.env, exchange === "notification_test" ? "diagnostic-test" : "health", {}, fetch, Date.now(), { diagnosticText }) }, 200, this.env);
      } catch (error) {
        return jsonResponse({ implementation: 7, exchange, notificationHealthVersion: 1, ok: false,
          error: /^(telegram_[a-z_]+|alert_secret_unavailable)$/.test(error.message) ? error.message : "telegram_unavailable" }, 503, this.env);
      }
    }
    if (exchange === "chain_monitor") {
      const value = await this.refreshChainMonitor();
      const result = publicChainMonitor(value);
      const unavailable = [...new Map(result.rows.filter(row => row.directConfigured && row.blockState === "source_error")
        .map(row => [row.chain, { chain: row.chain, network: row.network, samples: row.samples,
          proposed: value.probes?.[row.chain]?.proposed, batchError: value.probes?.[row.chain]?.batchError || "",
          state: value.chains?.[row.chain]?.state, candidate: value.chains?.[row.chain]?.candidate,
          candidateCount: value.chains?.[row.chain]?.candidateCount, stateCheckedAt: value.chains?.[row.chain]?.checkedAt,
          sources: (value.probes?.[row.chain]?.providers || []).map(source => ({ host: new URL(source.url).hostname, status: source.status, error: source.error,
            checkedAt: source.checkedAt, nextRetryAt: source.nextRetryAt || 0 })) }])).values()];
      const alertStatus = await chainAlertStatus(this.state.storage);
      const exposure = Object.values(await this.readChainAlertExposure(result.rows.filter(row => row.scope === "supported")));
      await this.refreshExchangeAlerts();
      const exchangeStatus = await chainAlertStatus(this.state.storage);
      return jsonResponse({ implementation: 7, monitorVersion: 19, probeVersion: result.probeVersion, alertFormatVersion: alertStatus.alertFormatVersion, cycle: value.cycle || null,
        referenceRows: result.rows.filter(row => row.scope === "related").length,
        checkedAt: result.checkedAt, stale: result.stale, errors: result.errors, coverage: result.coverage,
        unavailable,
        degradedSources: result.coverage.redundancyDegraded.map(row => ({ ...row,
          sources: (value.probes?.[row.chain]?.providers || []).map(source => ({ host: new URL(source.url).hostname, status: source.status, error: source.error,
            checkedAt: source.checkedAt, nextRetryAt: source.nextRetryAt || 0 })) })),
        notifications: { configured: alertStatus.configured, connected: alertStatus.connected, enabled: alertStatus.enabled,
          pending: alertStatus.pending, lastError: alertStatus.lastError, minimumHaltMinutes: alertStatus.minimumHaltMinutes,
          confirmations: alertStatus.confirmations, recoveryNotifications: alertStatus.recoveryNotifications, blockAlertExchanges: alertStatus.blockAlertExchanges,
          blockAlertValueLimitsKrw: alertStatus.blockAlertValueLimitsKrw,
          exchangeNoticeVersion: exchangeStatus.exchangeNoticeVersion, exchangeSources: exchangeStatus.exchangeSources,
          fastNotices: this.fastNotices.status(), upbitKeyConfigured: exchangeStatus.upbitKeyConfigured },
        holdingsCoverage: { targets: exposure.length, quantities: exposure.filter(row => row.quantity !== null).length,
          valuations: exposure.filter(row => row.valueKrw !== null).length, modifiedQuantities: exposure.filter(row => row.quantityModified && row.quantity !== null).length },
        backupMonitoring: [...new Map(result.rows.filter(row => row.source === "upbit_backup").map(row => [row.chain,
          { chain: row.chain, state: row.blockState, blockAt: row.blockAt, checkedAt: row.sourceCheckedAt }])).values()],
        coinCounts: Object.fromEntries(["upbit", "bithumb"].map(board => [board, new Set(result.rows.filter(row => row.exchange === board).map(row => row.symbol)).size])),
        rowCount: result.rows.length, blockCovered: result.rows.filter(row => ["normal", "early_warning", "node_delayed", "rpc_delayed", "halt_suspected", "checking", "backup_monitor"].includes(row.blockState)).length,
        blockUnknown: result.rows.filter(row => row.scope !== "asset" && ["unknown", "source_error"].includes(row.blockState)).length,
        unconnectedNetworks: [...new Set(result.rows.filter(row => row.scope === "supported" && row.blockState === "unknown").map(row => row.network))].slice(0, 30),
        anomalies: result.rows.filter(row => ["early_warning", "node_delayed", "rpc_delayed", "halt_suspected"].includes(row.blockState)).map(row => ({ exchange: row.exchange, symbol: row.symbol, network: row.network, state: row.blockState })),
        cfx: result.rows.filter(row => row.symbol === "CFX"), events: result.events.slice(0, 5) }, 200, this.env);
    }
    const started = Date.now();
    if (exchange === "bithumb_audit") {
      const market = await this.readMarketData();
      const assets = Object.values(market?.bithumbAudit?.assets || {});
      const samples = (market?.boards?.bithumb || []).filter(row => ["BTC", "ETH", "USDT"].includes(row.symbol) && row.coinType);
      const response = samples.length ? await this.handleBithumbAuditRequest(new URL(`https://board-store/api/bithumb-audit?coins=${samples.map(row => row.coinType).join(",")}`)) : null;
      const live = response?.ok ? Object.values((await response.json()).assets || {}) : [];
      return jsonResponse({ implementation: 7, exchange, auditVersion: 1, total: assets.length,
        quoteCount: live.filter(row => row.quantity != null && !row.quantityError).length,
        quantityCount: assets.filter(row => row.quantity != null).length, networkCount: assets.filter(row => row.networks?.length).length,
        samples: live.map(row => ({ symbol: row.symbol, quantity: row.quantity, sourceAt: row.sourceAt, networks: row.networks, error: Boolean(row.quantityError || row.networksError) })) }, 200, this.env);
    }
    if (exchange === "kucoin_spot") {
      return jsonResponse({ error: "feature_removed" }, 410, this.env);
    }
    if (exchange === "resources") {
      const sourceChecks = {};
      try {
        const response = await this.handleL2FeesRequest("l2");
        const fees = await response.json();
        const current = !fees.stale && fees.fetchedAt > 0 && fees.fetchedAt <= Date.now() + 5000 && Date.now() - fees.fetchedAt <= 20 * 60000;
        sourceChecks.l2fees = Boolean(current && fees.rows?.some(row => Number.isFinite(row.total24h)));
        const l1 = await (await this.handleL2FeesRequest("l1")).json();
        sourceChecks.l1fees = Boolean(!l1.stale && l1.fetchedAt > 0 && l1.fetchedAt <= Date.now() + 5000
          && Date.now() - l1.fetchedAt <= 20 * 60000 && l1.rows?.some(row => Number.isFinite(row.total24h)));
      } catch (_) { sourceChecks.l1fees = sourceChecks.l2fees = false; }
      try {
        const news = await this.refreshNewsStore();
        sourceChecks.news = news.coinNewsSynced !== false && !news.stale && news.store.items.length > 0 && news.store.fetchedAt <= Date.now() + 5000
          && Date.now() - news.store.fetchedAt <= Math.max(getNewsCacheMs(this.env) * 2, 20 * 60000);
      } catch (_) { sourceChecks.news = false; }
      const telegram = await this.state.storage.get(TELEGRAM_STATUS_KEY) || {};
      sourceChecks.telegram = TELEGRAM_CHANNELS.every(channel => {
        const status = telegram[channel];
        return status && !status.error && !status.pending && !status.pollSoon && status.lastSuccessAt > 0 && status.lastSuccessAt <= Date.now() + 5000
          && Date.now() - status.lastSuccessAt <= 30 * 60000;
      });
      const market = await this.readMarketData();
      if (market) this.updateNoticeSpotIndex(market);
      const notices = this.noticeCatalogHealth();
      sourceChecks.notice_catalog = !notices.indexError && !notices.persistenceError && notices.listings.every(row => !row.delayed);
      sourceChecks.notice_market_caps = !notices.indexError && !notices.caps.delayed;
      const current = market?.generatedAt > 0 && market.generatedAt * 1000 <= Date.now() + 5000 && Date.now() - market.generatedAt * 1000 <= 30 * 60000;
      sourceChecks.market_snapshot = Boolean(current);
      sourceChecks.futures_listings = ["binance", "bybit", "okx", "coinbase", "bitget", "gateio"].every(exchange => {
        const entry = market?.futuresListings?.[exchange];
        return entry?.version === 2 && entry.quoteAsset === (exchange === "coinbase" ? "USDC" : "USDT")
          && !entry.error && Object.keys(entry.assets || {}).length > 0 && Object.keys(entry.links || {}).length > 0
          && entry.observedAt > 0 && entry.observedAt * 1000 <= Date.now() + 60000
          && Date.now() - entry.observedAt * 1000 <= 30 * 60000;
      });
      for (const key of ["defillama"]) {
        const component = market?.refreshHealth?.components?.[key];
        sourceChecks[key] = Boolean(current && component?.state === "healthy" && component.lastSuccessAt > 0
          && component.lastSuccessAt * 1000 <= Date.now() + 5000
          && Date.now() - component.lastSuccessAt * 1000 <= 30 * 60000);
      }
      return jsonResponse({ implementation: 7, exchange, sourceChecks, listingAlertHealth: notices }, 200, this.env);
    }
    if (exchange === "coinbase_futures") {
      const response = await this.handleCoinbaseFuturesRequest();
      const value = await response.json();
      return jsonResponse({ implementation: 7, exchange, quoteCount: value.rows.filter(row => row.priceUsd > 0).length,
        error: value.error || (value.stale ? "coinbase_futures_stale" : ""), observedAt: value.observedAt,
        targets: value.rows.filter(row => ["BTC", "ETH", "SOL"].includes(row.symbol)).map(row => ({ contract: row.contractId, last: row.priceUsd, mark: row.markPrice, at: row.futuresQuoteAt })) }, 200, this.env);
    }
    if (exchange === "audit") {
      const market = await this.readMarketData();
      const fields = row => ({ symbol: row.symbol, compareSymbol: row.compareSymbol, englishName: row.englishName,
        koreanName: row.koreanName, nameKeys: row.nameKeys, coingeckoId: row.coingeckoId,
        marketIdentityVerified: row.marketIdentityVerified, assetIdentityConflict: row.assetIdentityConflict });
      const infoFor = (symbol, board) => {
        const entry = market?.coinInfo?.[symbol]?.sources?.[board];
        return entry ? { sources: { [board]: { englishName: entry.englishName, explorer: entry.explorer, explorerUrl: entry.explorerUrl } } } : {};
      };
      const quotes = new Map();
      await Promise.all(["upbit", "bithumb"].map(async board => {
        const response = await this.handleComparisonQuotesRequest(new URL(`https://board-store/api/price-difference-quotes?exchange=${board}`));
        if (this.comparisonQuotePromises.has(board)) await this.comparisonQuotePromises.get(board);
        quotes.set(board, await this.state.storage.get(`price-difference-quotes-v1:${board}`) || await response.json());
      }));
      const local = ["upbit", "bithumb"].flatMap(board => (market?.boards?.[board] || []).map(row => ({ board, row: fields(row), info: infoFor(row.symbol, board),
        priceAvailable: toPositiveNumber(quotes.get(board)?.prices?.[row.symbol]) !== null,
        observedAt: quotes.get(board)?.observedAt || 0 })));
      const references = await Promise.all(["binance", "coinbase", ...Object.keys(ADDITIONAL_SPOT_SOURCES)].map(async board => {
        const response = await this.handleComparisonQuotesRequest(new URL(`https://board-store/api/price-difference-quotes?exchange=${board}`));
        let payload = await response.json();
        if (this.comparisonQuotePromises.has(board)) {
          await this.comparisonQuotePromises.get(board);
          payload = await (await this.handleComparisonQuotesRequest(new URL(`https://board-store/api/price-difference-quotes?exchange=${board}`))).json();
        }
        const rows = Object.hasOwn(ADDITIONAL_SPOT_SOURCES, board)
          ? Object.entries(payload.assets || {}).filter(([symbol]) => !payload.identityCandidatesOnly || toPositiveNumber(payload.prices?.[symbol]))
            .map(([symbol, asset]) => ({ symbol, englishName: asset[0], paprikaId: asset[1],
            comparisonIdentity: { officialName: board === "gateio" && asset[1] === `gate-${symbol.toLowerCase()}`, contracts: asset[2] || [] } }))
          : (market?.boards?.[board] || []).map(row => {
            const item = fields(row);
            const asset = payload.assets?.[item.symbol];
            if (asset && asset[0].toLowerCase() === String(item.englishName || "").toLowerCase()) item.comparisonIdentity = { officialName: true };
            return item;
          });
        return { board, rows, pricedSymbols: Object.keys(payload.prices || {}), observedAt: payload.observedAt || 0,
          catalogAt: payload.catalogAt || 0, error: payload.error || payload.identityError || "" };
      }));
      const fx = await this.readComparisonFx();
      return jsonResponse({ implementation: 7, monitorVersion: 1, exchange, elapsedMs: Date.now() - started,
        fxUsable: comparisonFxUsable(fx) && !fx.stale, local, references }, 200, this.env);
    }
    if (exchange === "fx") {
      const response = await this.handleComparisonFxRequest();
      return jsonResponse({ implementation: 7, exchange, status: response.status, elapsedMs: Date.now() - started,
        ...(await response.json()) }, 200, this.env);
    }
    if (exchange === "bootstrap") {
      const value = await this.readComparisonBootstrap();
      return jsonResponse({ implementation: 7, exchange, elapsedMs: Date.now() - started, fx: value.fx, direct: value.direct,
        counts: Object.fromEntries(Object.entries(value.quotes).map(([board, quote]) => [board, Object.keys(quote.prices || {}).length])) }, 200, this.env);
    }
    if (exchange === "telegram") {
      const result = await this.refreshTelegramIssues(false, true);
      const archiveRepair = await this.repairTelegramArchive();
      const matchingRepair = await this.repairTelegramMatching();
      const market = await this.readMarketData(), catalog = this.coinContentCatalog(market);
      const catalogConflicts = [...catalog.symbols].filter(([, assets]) => assets.size > 1).map(([symbol, assets]) => ({
        symbol, assets: [...assets], names: [["canonical", market?.coinInfo?.[symbol]],
          ...Object.entries(market?.boards || {}).flatMap(([board, rows]) => (rows || []).filter(row => row.symbol === symbol).map(row => [board, row]))]
          .filter(([, row]) => row).map(([board, row]) => ({ board, englishName: row.englishName || "", koreanName: row.koreanName || "",
            coingeckoId: row.coingeckoId || "", verified: row.marketIdentityVerified === true, conflict: row.assetIdentityConflict === true })),
      }));
      const candidates = [...(catalog.symbols.get("WLFI") || [])];
      const coverage = [];
      for (const asset of candidates) {
        const ready = await this.ensureCoinContentAsset(asset);
        const counts = ready ? this.coinContentSql().exec("SELECT news_total, telegram_total FROM coin_content_assets WHERE asset = ?", asset).toArray()[0] : null;
        const recent = ready ? this.coinContentSql().exec("SELECT id FROM coin_content_entries WHERE asset = ? AND source = 'telegram' ORDER BY created_at DESC LIMIT 3", asset).toArray().map(row => row.id) : [];
        coverage.push({ asset, news: counts?.news_total || 0, telegram: counts?.telegram_total || 0, recentIds: recent });
      }
      return jsonResponse({ implementation: 7, telegramVersion: 9, exchange, ...result, archiveRepair, matchingRepair, catalogConflicts,
        matchingDiagnostics: { symbol: "WLFI", candidates, coverage,
          names: Object.entries(market?.boards || {}).flatMap(([board, rows]) => (rows || []).filter(row => row.symbol === "WLFI")
            .map(row => ({ board, englishName: row.englishName || "", koreanName: row.koreanName || "" }))) } }, 200, this.env);
    }
    if (exchange === "delivery") {
      const market = await this.readMarketData();
      if (!market) return jsonResponse({ error: "market_data_not_ready" }, 503, this.env);
      const warmSnapshotMs = Date.now() - started;
      const bootstrap = await this.readComparisonBootstrap();
      const bytes = value => new TextEncoder().encode(JSON.stringify(value)).byteLength;
      const publicFullBytes = bytes({ ...marketDataWithoutRefreshHistory(market), comparisonBootstrap: bootstrap });
      const marketBytes = bytes({ ...marketDataForScope(market, "market"), comparisonBootstrap: bootstrap });
      const asset = "BTC:bitcoin", contentPage = await this.readCoinContentPage(asset, "news", 1);
      const legacy = await this.state.storage.get(COIN_ISSUES_PREFIX + "auto:" + asset) || [];
      const firstId = contentPage.records[0] && JSON.parse(contentPage.records[0].summary_json).id;
      const detailRowsRead = firstId ? await this.state.storage.transaction(async () => {
        const cursor = this.coinContentSql().exec("SELECT post_json FROM coin_content_entries WHERE asset = ? AND id = ?", asset, firstId);
        cursor.toArray();
        return cursor.rowsRead;
      }) : 0;
      return jsonResponse({ implementation: 7, securityVersion: 1, deliveryVersion: 1, coinContentVersion: 3, coinRetentionVersion: 2,
        coinContentIndexVersion: 1, coinContentRead: { totalNews: contentPage.total, pageItems: contentPage.records.length,
          pageRowsRead: contentPage.rowsRead, detailRowsRead, pageRecordBytes: bytes(contentPage.records), legacyAutomaticArrayBytes: bytes(legacy) },
        coinNewsLimit: COIN_NEWS_LIMIT, telegramIssueLimit: COIN_TELEGRAM_LIMIT, manualIssueCountLimit: null, exchange, warmSnapshotMs, publicFullBytes, marketBytes,
        reductionPercent: Math.round((1 - marketBytes / publicFullBytes) * 100),
        sectionBytes: Object.fromEntries(["futures", "ranking", "audit", "search"].map(scope => [scope,
          bytes({ ...marketDataForScope(market, scope, true), comparisonBootstrap: bootstrap })])),
        bitcoinIntroductionBytes: bytes({ symbol: "BTC", generatedAt: market.generatedAt, info: market.coinInfo?.BTC || null }),
      }, 200, this.env);
    }
    const response = await this.handleComparisonQuotesRequest(new URL(`https://board-store/api/price-difference-quotes?exchange=${encodeURIComponent(exchange)}`));
    const payload = await response.json();
    const market = await this.readMarketData();
    const symbols = ["SOON", "BEAM", "BEAMX", "FLUID", "PIEVERSE", "CC", "WAVES", "B3"];
    return jsonResponse({ implementation: 7, exchange, status: response.status, elapsedMs: Date.now() - started,
      quoteCount: Object.keys(payload.prices || {}).length, identityCount: Object.keys(payload.assets || {}).length,
      error: payload.error || "", errorDetail: payload.errorDetail || "", identityError: payload.identityError || "",
      identityErrorDetail: payload.identityErrorDetail || "", observedAt: payload.observedAt || 0,
      targets: symbols.map(symbol => ({ symbol, price: payload.prices?.[symbol] ?? null, identity: payload.assets?.[symbol] || null,
        localNames: ["upbit", "bithumb", "binance", "coinbase"].flatMap(board => (market?.boards?.[board] || [])
          .filter(row => row.symbol === symbol).map(row => ({ board, englishName: row.englishName, koreanName: row.koreanName,
            coingeckoId: row.coingeckoId || "", verified: row.marketIdentityVerified, contracts: row.contractAddresses || [] }))) })) }, 200, this.env);
  }

  async loadL2Fees() {
    const stored = await this.state.storage.get(L2_FEES_KEY);
    const now = Date.now();
    if (stored && now - stored.checkedAt < (stored.stale ? L2_FEES_RETRY_MS : L2_FEES_CACHE_MS)) {
      return { ...stored, cached: true };
    }
    try {
      const source = await fetchJsonWithTimeout(L2_FEES_ENDPOINT);
      const payload = normalizeL2Fees(source, now);
      payload.l1Rows = normalizeL1Fees(source, now).rows;
      await this.state.storage.put(L2_FEES_KEY, payload);
      return payload;
    } catch (_error) {
      const payload = stored?.rows?.length
        ? { ...stored, checkedAt: now, stale: true }
        : { rows: [], l1Rows: [], fetchedAt: 0, checkedAt: now, stale: true, sourceUrl: "https://defillama.com/fees/chains" };
      await this.state.storage.put(L2_FEES_KEY, payload);
      return payload;
    }
  }

  async handleL2FeesRequest(layer = "l2") {
    if (!this.l2FeesPromise) {
      this.l2FeesPromise = this.loadL2Fees().finally(() => { this.l2FeesPromise = null; });
    }
    const { l1Rows, ...shared } = await this.l2FeesPromise;
    const payload = { ...shared, rows: layer === "l1" ? l1Rows || [] : shared.rows };
    return jsonResponse(payload, payload.rows.length ? 200 : 503, this.env);
  }

  async refreshNewsStore(force = false) {
    if (this.newsRefreshPromise) return this.newsRefreshPromise;
    this.newsRefreshPromise = (async () => {
      const status = await this.state.storage.get("news-refresh-status-v1");
      if (status?.failedAt && Date.now() - status.failedAt < 60000) {
        return { store: await this.readNewsStore(), stale: true, error: "news_refresh_backoff" };
      }
      const result = await this.loadNewsStore(force);
      await this.state.storage.put("news-refresh-status-v1", { failedAt: result.stale ? Date.now() : 0 });
      const sync = await this.syncCoinNewsSafely();
      return { ...result, coinNewsSynced: sync.ok };
    })().finally(() => { this.newsRefreshPromise = null; });
    return this.newsRefreshPromise;
  }

  async loadNewsStore(force = false) {
    const now = Date.now();
    const cacheMs = getNewsCacheMs(this.env);
    const store = await this.readNewsStore();
    if (!force && store.items.length && now - store.fetchedAt < cacheMs) {
      return { store, cached: true };
    }
    try {
      let baseItems = store.items;
      let seededAt = store.seededAt;
      if (!seededAt) {
        const seedItems = await fetchSeedNewsItems(this.env);
        if (seedItems.length) {
          baseItems = mergeNewsItems(baseItems, seedItems, getNewsStoreLimit(this.env));
          seededAt = now;
        }
      }
      const latest = await fetchCoinnessNews(this.env);
      const merged = mergeNewsItems(baseItems, latest.items, getNewsStoreLimit(this.env));
      const nextStore = await this.writeNewsStore({
        fetchedAt: now,
        seededAt,
        items: merged,
      });
      if (nextStore.items.length) {
        lastGoodNews = { ...latest, items: nextStore.items };
      }
      return { store: nextStore };
    } catch (error) {
      if (store.items.length) {
        return {
          store,
          stale: true,
          error: error instanceof Error ? error.message : "coinness_fetch_failed",
        };
      }
      const fallback = await fetchCoinnessNewsSafely(this.env);
      return {
        store: {
          fetchedAt: 0,
          items: sortNewsItems(fallback.items || []).slice(0, getNewsStoreLimit(this.env)),
        },
        stale: true,
        error: fallback.error || (error instanceof Error ? error.message : "coinness_fetch_failed"),
      };
    }
  }

  async handleNewsRequest(request, url) {
    const force = url.searchParams.get("refresh") === "1";
    const result = await this.refreshNewsStore(force);
    return newsPageResponse(result.store, url, this.env, result);
  }

  async recordUsageBeacon(body) {
    const rawBytes = Math.max(0, Math.floor(Number(body?.bytes) || 0));
    const bytes = Math.min(rawBytes, USAGE_BEACON_MAX_BYTES);
    const now = Date.now();
    const monthKey = getKstMonthKey(now);
    const dayKey = getKstDateKey(now);
    const hourKey = getKstHourKey(now);
    const stats = await this.readUsageStats();
    stats.months[monthKey] = normalizeUsageBucket(stats.months[monthKey]);
    stats.days[dayKey] = normalizeUsageBucket(stats.days[dayKey]);
    stats.hours[hourKey] = normalizeUsageBucket(stats.hours[hourKey]);
    stats.months[monthKey].views += 1;
    stats.months[monthKey].samples += bytes > 0 ? 1 : 0;
    stats.months[monthKey].bytes += bytes;
    stats.months[monthKey].lastSeen = now;
    stats.days[dayKey].views += 1;
    stats.days[dayKey].samples += bytes > 0 ? 1 : 0;
    stats.days[dayKey].bytes += bytes;
    stats.days[dayKey].lastSeen = now;
    stats.hours[hourKey].views += 1;
    stats.hours[hourKey].samples += bytes > 0 ? 1 : 0;
    stats.hours[hourKey].bytes += bytes;
    stats.hours[hourKey].lastSeen = now;
    stats.totalViews += 1;
    stats.totalBytes += bytes;
    stats.firstSeen = stats.firstSeen || now;
    stats.lastSeen = now;

    return this.writeUsageStats(pruneUsageStats(stats, now));
  }

  async recordServerTransfer(kind, bytesValue) {
    const bytes = Math.max(0, Math.floor(Number(bytesValue) || 0));
    if (!bytes) return this.readUsageStats();
    const isMedia = kind === "media";
    const now = Date.now();
    const monthKey = getKstMonthKey(now);
    const dayKey = getKstDateKey(now);
    const hourKey = getKstHourKey(now);
    const stats = await this.readUsageStats();
    stats.months[monthKey] = normalizeUsageBucket(stats.months[monthKey]);
    stats.days[dayKey] = normalizeUsageBucket(stats.days[dayKey]);
    stats.hours[hourKey] = normalizeUsageBucket(stats.hours[hourKey]);
    [stats.months[monthKey], stats.days[dayKey], stats.hours[hourKey]].forEach((bucket) => {
      if (isMedia) {
        bucket.mediaBytes += bytes;
        bucket.mediaRequests += 1;
      } else {
        bucket.apiBytes += bytes;
        bucket.apiRequests += 1;
      }
      bucket.lastSeen = now;
    });
    if (isMedia) {
      stats.totalMediaBytes += bytes;
      stats.totalMediaRequests += 1;
    } else {
      stats.totalApiBytes += bytes;
      stats.totalApiRequests += 1;
    }
    stats.firstSeen = stats.firstSeen || now;
    stats.lastSeen = now;
    return this.writeUsageStats(pruneUsageStats(stats, now));
  }

  async recordMediaDownload(bytesValue) {
    return this.recordServerTransfer("media", bytesValue);
  }

  async recordApiResponse(response) {
    const bytes = Math.max(0, Math.floor(Number(response?.headers?.get("X-Response-Bytes")) || 0));
    if (bytes && typeof this.state.waitUntil === "function") {
      const recording = (this.apiTransferQueue || Promise.resolve()).then(() => this.recordServerTransfer("api", bytes));
      this.apiTransferQueue = recording.catch(() => {});
      this.state.waitUntil(this.apiTransferQueue);
    } else if (bytes) await this.recordServerTransfer("api", bytes);
    return response;
  }

  async backupLegacyMedia(mediaId, media) {
    if (!hasBackupR2(this.env) || !media || media.storage === "r2") return 0;
    let copied = 0;
    const chunkCount = Math.max(0, Math.floor(Number(media.chunkCount) || 0));
    if (chunkCount > 0) {
      for (let index = 0; index < chunkCount; index += 1) {
        const bytes = await this.state.storage.get(getBoardMediaChunkKey(mediaId, index), { noCache: true });
        if (!bytes || !Number(bytes.byteLength)) continue;
        const key = `${BACKUP_LEGACY_MEDIA_PREFIX}${mediaId}/chunks/${index}`;
        if (await putBackupObjectIfMissing(this.env.BACKUP_BUCKET, key, bytes, {
          mediaId,
          chunkIndex: index,
          source: "durable-object",
        })) copied += 1;
      }
      return copied;
    }
    if (media.bytes && Number(media.bytes.byteLength) > 0) {
      const key = `${BACKUP_LEGACY_MEDIA_PREFIX}${mediaId}/inline`;
      if (await putBackupObjectIfMissing(this.env.BACKUP_BUCKET, key, media.bytes, {
        mediaId,
        source: "durable-object",
      })) copied += 1;
    }
    return copied;
  }

  async *backupStorageEntries(prefix) {
    let startAfter;
    for (;;) {
      const batch = await this.state.storage.list({ prefix, limit: 1, noCache: true, ...(startAfter ? { startAfter } : {}) });
      if (!batch.size) return;
      for (const [key, value] of batch) {
        startAfter = key;
        yield [key, value];
      }
    }
  }

  async *backupMediaMetadata(stats) {
    let startAfter;
    for (;;) {
      const batch = await this.state.storage.list({ prefix: BOARD_MEDIA_KEY_PREFIX, limit: 1, noCache: true,
        ...(startAfter ? { startAfter } : {}) });
      if (!batch.size) return;
      for (const [key, value] of batch) {
        startAfter = key;
        if (key.startsWith(BOARD_MEDIA_UPLOAD_KEY_PREFIX)) {
          startAfter = BOARD_MEDIA_UPLOAD_KEY_PREFIX + "\uffff";
          continue;
        }
        const chunkAt = key.indexOf(":chunk:");
        if (chunkAt !== -1) {
          startAfter = key.slice(0, chunkAt + 7) + "\uffff";
          continue;
        }
        const mediaId = key.slice(BOARD_MEDIA_KEY_PREFIX.length);
        if (!isSafeBoardMediaId(mediaId) || !value || typeof value !== "object") continue;
        // Metadata sorts before its chunks; jump past them without loading their bytes.
        startAfter = key + ":chunk:\uffff";
        stats.legacyObjectsCopied += await this.backupLegacyMedia(mediaId, value);
        const { bytes: _bytes, ...metadata } = value;
        stats.media++;
        yield { id: mediaId, ...metadata };
      }
    }
  }

  async readMediaMetadataForBackup() {
    const stats = { media: 0, legacyObjectsCopied: 0 }, media = [];
    for await (const item of this.backupMediaMetadata(stats)) media.push(item);
    return { media, legacyObjectsCopied: stats.legacyObjectsCopied };
  }

  async *dailyBackupJson(createdAt, stats) {
    yield `{"schemaVersion":${BACKUP_SCHEMA_VERSION},"createdAt":${JSON.stringify(createdAt)},"source":"coin-board-auth/BoardStore/free-board","data":{`;
    const sections = [
      ["members", () => this.readMembers()], ["posts", () => this.readPosts()],
      ["categories", () => this.readCategories()], ["screenSettings", () => this.readScreenSettingsRecord()],
      ["adminLogs", () => this.readAdminLogs()], ["usageStats", () => this.readUsageStats()],
      ["news", () => this.readNewsStore()], ["marketData", () => this.readMarketData()],
      ["exchangeHistory", () => this.readExchangeHistory()],
      ["noticeSpotInventory", () => this.readNoticeSpotInventory()],
    ];
    let first = true;
    for (const [name, read] of sections) {
      yield `${first ? "" : ","}${JSON.stringify(name)}:`;
      first = false;
      const value = await read();
      if (name === "members" || name === "posts") stats[name] = value.length;
      if (name === "news") stats.news = value.items.length;
      yield JSON.stringify(value ?? null);
    }
    for (const [name, prefix] of [["coinIssues", COIN_ISSUES_PREFIX], ["boardDailyPostCounts", BOARD_DAILY_POST_KEY_PREFIX]]) {
      yield `,${JSON.stringify(name)}:{`;
      let firstEntry = true;
      for await (const [key, value] of this.backupStorageEntries(prefix)) {
        yield `${firstEntry ? "" : ","}${JSON.stringify(key)}:${JSON.stringify(value)}`;
        firstEntry = false;
      }
      yield "}";
    }
    yield ',"media":[';
    let firstMedia = true;
    for await (const media of this.backupMediaMetadata(stats)) {
      yield `${firstMedia ? "" : ","}${JSON.stringify(media)}`;
      firstMedia = false;
    }
    yield "]}}";
  }

  async createDailyBackup(now = Date.now()) {
    const date = getBackupDateKey(now);
    if (this.dailyBackupOperation) {
      if (this.dailyBackupOperation.date === date) return (await this.dailyBackupOperation.promise).clone();
      await this.dailyBackupOperation.promise;
      return this.createDailyBackup(now);
    }
    const promise = this.createDailyBackupSnapshot(now);
    const operation = { date, promise };
    this.dailyBackupOperation = operation;
    try { return (await promise).clone(); }
    finally { if (this.dailyBackupOperation === operation) this.dailyBackupOperation = null; }
  }

  async createDailyBackupSnapshot(now) {
    if (!hasBackupR2(this.env)) {
      return jsonResponse({ error: "backup_storage_not_configured" }, 503, this.env);
    }
    const key = `${BACKUP_DATABASE_PREFIX}${getBackupDateKey(now)}.cbk`;
    const existing = await this.env.BACKUP_BUCKET.head(key);
    if (existing) {
      const pruned = await pruneDatabaseBackups(this.env, now);
      return jsonResponse({
        ok: true,
        key,
        createdAt: String(existing.customMetadata?.createdAt || existing.uploaded || ""),
        encryptedBytes: existing.size,
        formatVersion: existing.customMetadata?.encryption === "AES-256-GCM-framed-v2" ? 2 : 1,
        reused: true,
        pruned,
      }, 200, this.env);
    }
    const createdAt = new Date(now).toISOString();
    const stats = { members: 0, posts: 0, news: 0, media: 0, legacyObjectsCopied: 0 };
    const result = await putEncryptedBackup(this.env.BACKUP_BUCKET, key, this.dailyBackupJson(createdAt, stats), this.env, {
      schemaVersion: String(BACKUP_SCHEMA_VERSION),
      createdAt,
      encryption: "AES-256-GCM-framed-v2",
      source: "BoardStore-free-board",
    });
    const pruned = await pruneDatabaseBackups(this.env, now);
    return jsonResponse({
      ok: true,
      key,
      createdAt,
      ...result,
      reused: false,
      pruned,
      ...stats,
    }, 200, this.env);
  }

  async readMedia(id) {
    const media = await this.state.storage.get(getBoardMediaKey(id));
    if (!media || !media.contentType) return null;
    if (media.storage === "r2" && hasBoardMediaR2(this.env)) {
      return {
        contentType: String(media.contentType || "application/octet-stream"),
        fileName: media.fileName,
        size: media.size,
        chunkCount: Math.max(0, Math.floor(Number(media.chunkCount) || 0)),
        readChunk: (index) => readBoardMediaR2Chunk(this.env, id, index),
      };
    }
    if (media.chunkCount) {
      return {
        contentType: String(media.contentType || "application/octet-stream"),
        fileName: media.fileName,
        size: media.size,
        chunkCount: Math.max(0, Math.floor(Number(media.chunkCount) || 0)),
        readChunk: (index) => this.state.storage.get(getBoardMediaChunkKey(id, index)),
      };
    }
    if (!media.bytes) return null;
    return { bytes: media.bytes, contentType: String(media.contentType || "application/octet-stream"), fileName: media.fileName };
  }

  async deleteStoredMedia(id) {
    if (!isSafeBoardMediaId(id)) return false;
    const key = getBoardMediaKey(id);
    const media = await this.state.storage.get(key);
    if (!media || typeof media !== "object") return false;
    const chunkCount = Math.max(0, Math.floor(Number(media.chunkCount) || 0));
    if (media.storage === "r2") {
      if (!hasBoardMediaR2(this.env)) return false;
      const r2Keys = [];
      for (let index = 0; index < chunkCount; index += 1) {
        r2Keys.push(getBoardMediaR2ChunkKey(id, index));
      }
      await Promise.all(r2Keys.map((r2Key) => this.env.BOARD_MEDIA_BUCKET.delete(r2Key)));
      await this.state.storage.delete(key);
      return true;
    }
    const stateKeys = [key];
    for (let index = 0; index < chunkCount; index += 1) {
      stateKeys.push(getBoardMediaChunkKey(id, index));
    }
    await this.state.storage.delete(stateKeys);
    return true;
  }

  async cleanupUnreferencedMedia(candidateIds, posts) {
    const candidates = new Set(Array.from(candidateIds || []).filter(isSafeBoardMediaId));
    if (!candidates.size) return;
    const referenced = new Set();
    (Array.isArray(posts) ? posts : []).forEach((post) => {
      getPostBoardMediaIds(post).forEach((id) => referenced.add(id));
    });
    const removals = [...candidates]
      .filter((id) => !referenced.has(id))
      .map((id) => this.deleteStoredMedia(id));
    const results = await Promise.allSettled(removals);
    results.forEach((result) => {
      if (result.status === "rejected") console.error("board_media_cleanup_failed", result.reason);
    });
  }

  async writeMedia(request) {
    const contentType = getBoardMediaContentType(request);
    if (!contentType) return jsonResponse({ error: "unsupported_media_type" }, 415, this.env);
    const bytes = await readBoundedRequestBody(request, BOARD_MEDIA_R2_CHUNK_BYTES);
    if (!bytes?.byteLength) {
      return jsonResponse({ error: "media_too_large" }, 413, this.env);
    }
    const id = `media-${Date.now()}-${crypto.randomUUID().slice(0, 12)}`;
    const chunkCount = await writeBoardMediaChunks(bytes, (index, chunk) => (
      this.state.storage.put(getBoardMediaChunkKey(id, index), chunk)
    ));
    await this.state.storage.put(getBoardMediaKey(id), {
      contentType,
      fileName: getBoardMediaFileName(request),
      createdAt: Date.now(),
      size: bytes.byteLength,
      chunkCount,
    });
    const url = new URL(request.url);
    url.pathname = `/api/board/media/${id}`;
    url.search = "";
    return jsonResponse({ id, url: url.toString(), contentType, fileName: getBoardMediaFileName(request), size: bytes.byteLength }, 201, this.env);
  }

  async cleanupExpiredMediaUploads(now = Date.now()) {
    const records = await this.state.storage.list({ prefix: BOARD_MEDIA_UPLOAD_KEY_PREFIX });
    const cleanupTasks = [];
    for (const [key, value] of records) {
      if (!key.startsWith(BOARD_MEDIA_UPLOAD_KEY_PREFIX) || key.includes(":chunk:")) continue;
      const meta = value && typeof value === "object" ? value : {};
      const createdAt = Math.max(0, Math.floor(Number(meta.createdAt) || 0));
      if (createdAt && now - createdAt <= BOARD_MEDIA_UPLOAD_MAX_AGE_MS) continue;
      const uploadId = String(meta.uploadId || key.slice(BOARD_MEDIA_UPLOAD_KEY_PREFIX.length) || "");
      if (isSafeBoardMediaUploadId(uploadId)) {
        cleanupTasks.push(this.deleteMediaUpload(uploadId));
      }
    }
    if (cleanupTasks.length) await Promise.allSettled(cleanupTasks);
  }

  async readMediaUpload(uploadId) {
    if (!isSafeBoardMediaUploadId(uploadId)) return null;
    const meta = await this.state.storage.get(getBoardMediaUploadKey(uploadId));
    if (!meta || typeof meta !== "object") return null;
    return {
      uploadId,
      fileName: cleanBoardMediaFileName(meta.fileName),
      contentType: normalizeBoardMediaContentType(meta.contentType),
      size: Math.max(0, Math.floor(Number(meta.size) || 0)),
      chunkSize: Math.max(1, Math.floor(Number(meta.chunkSize) || BOARD_MEDIA_CHUNK_BYTES)),
      chunkCount: Math.max(0, Math.floor(Number(meta.chunkCount) || 0)),
      createdAt: Math.max(0, Math.floor(Number(meta.createdAt) || 0)),
      storage: meta.storage === "r2" ? "r2" : "durable_object",
      mediaId: isSafeBoardMediaId(meta.mediaId) ? meta.mediaId : "",
      uploadedChunks: Array.isArray(meta.uploadedChunks) ? meta.uploadedChunks : [],
      ownerRole: meta.ownerRole || "",
      ownerSubject: meta.ownerSubject || "",
    };
  }

  async withMediaUploadLock(uploadId, callback) {
    const previous = this.mediaUploadOperations.get(uploadId) || Promise.resolve();
    const operation = previous.catch(() => {}).then(callback);
    this.mediaUploadOperations.set(uploadId, operation);
    try {
      return await operation;
    } finally {
      if (this.mediaUploadOperations.get(uploadId) === operation) this.mediaUploadOperations.delete(uploadId);
    }
  }

  async canManageMediaUpload(request, meta) {
    const claims = await this.getActiveSessionClaims(request);
    return claims?.role === "admin" || (claims?.role === "member"
      && meta.ownerRole === "member" && meta.ownerSubject === claims.subject);
  }

  async deleteMediaUpload(uploadId, meta, options = {}) {
    const safeMeta = meta || await this.readMediaUpload(uploadId);
    const deleteChunks = options.deleteChunks !== false;
    const chunkCount = Math.max(0, Math.floor(Number(safeMeta?.chunkCount) || 0));
    const stateDeleteKeys = [getBoardMediaUploadKey(uploadId)];
    if (safeMeta?.storage !== "r2" && deleteChunks) {
      for (let index = 0; index < chunkCount; index += 1) {
        stateDeleteKeys.push(getBoardMediaUploadChunkKey(uploadId, index));
      }
    }
    await this.state.storage.delete(stateDeleteKeys);
    if (safeMeta?.storage === "r2" && deleteChunks && hasBoardMediaR2(this.env)) {
      const mediaId = safeMeta.mediaId || "";
      const r2DeleteKeys = [];
      for (let index = 0; mediaId && index < chunkCount; index += 1) {
        r2DeleteKeys.push(getBoardMediaR2ChunkKey(mediaId, index));
      }
      await Promise.all(r2DeleteKeys.map((key) => this.env.BOARD_MEDIA_BUCKET.delete(key)));
    }
  }

  expectedMediaUploadChunkSize(meta, index) {
    if (index < 0 || index >= meta.chunkCount) return 0;
    if (index < meta.chunkCount - 1) return meta.chunkSize;
    return meta.size - (meta.chunkSize * (meta.chunkCount - 1));
  }

  async createMediaUpload(request) {
    const access = await this.getBoardWriteClaims(request);
    if (access.response) return access.response;
    const body = await parseJsonBody(request);
    const size = Math.max(0, Math.floor(Number(body?.size) || 0));
    if (!size || size > BOARD_MEDIA_MAX_BYTES) {
      return jsonResponse({ error: "media_too_large" }, 413, this.env);
    }
    const uploadId = `upload-${Date.now()}-${crypto.randomUUID().slice(0, 12)}`;
    const mediaId = `media-${Date.now()}-${crypto.randomUUID().slice(0, 12)}`;
    const useR2 = hasBoardMediaR2(this.env);
    const chunkSize = useR2 ? BOARD_MEDIA_R2_CHUNK_BYTES : BOARD_MEDIA_CHUNK_BYTES;
    const chunkCount = Math.ceil(size / chunkSize);
    const meta = {
      uploadId,
      mediaId,
      ownerRole: access.claims.role,
      ownerSubject: access.claims.subject,
      fileName: cleanBoardMediaFileName(body?.fileName || "attachment"),
      contentType: normalizeBoardMediaContentType(body?.contentType),
      size,
      chunkSize,
      chunkCount,
      storage: useR2 ? "r2" : "durable_object",
      createdAt: Date.now(),
      uploadedChunks: [],
    };
    await this.state.storage.put(getBoardMediaUploadKey(uploadId), meta);
    // Cleanup is shared by concurrent starts and must not delay a new transfer.
    if (!this.mediaUploadCleanupPromise) {
      this.mediaUploadCleanupPromise = this.cleanupExpiredMediaUploads()
        .catch((error) => console.error("media_upload_cleanup_failed", error))
        .finally(() => { this.mediaUploadCleanupPromise = null; });
    }
    if (typeof this.state.waitUntil === "function") this.state.waitUntil(this.mediaUploadCleanupPromise);
    else await this.mediaUploadCleanupPromise;
    return jsonResponse({
      uploadId,
      chunkSize,
      chunkCount,
      size,
      storage: meta.storage,
      parallelChunks: useR2 ? BOARD_MEDIA_R2_PARALLEL_CHUNKS : 8,
    }, 201, this.env);
  }

  async writeMediaUploadChunk(request, uploadId, index) {
    const meta = await this.readMediaUpload(uploadId);
    if (!meta) return jsonResponse({ error: "upload_not_found" }, 404, this.env);
    if (!await this.canManageMediaUpload(request, meta)) return jsonResponse({ error: "upload_owner_required" }, 403, this.env);
    if (Date.now() - meta.createdAt > BOARD_MEDIA_UPLOAD_MAX_AGE_MS) {
      await this.deleteMediaUpload(uploadId, meta);
      return jsonResponse({ error: "upload_expired" }, 410, this.env);
    }
    if (!Number.isInteger(index) || index < 0 || index >= meta.chunkCount) {
      return jsonResponse({ error: "invalid_chunk_index" }, 400, this.env);
    }
    const expectedSize = this.expectedMediaUploadChunkSize(meta, index);
    const bytes = await readBoundedRequestBody(request, expectedSize);
    if (!bytes) return jsonResponse({ error: "media_too_large" }, 413, this.env);
    if (!bytes.byteLength || bytes.byteLength !== expectedSize) {
      return jsonResponse({ error: "invalid_chunk_size", expectedSize, actualSize: bytes.byteLength }, 400, this.env);
    }
    if (meta.storage === "r2") {
      if (!hasBoardMediaR2(this.env) || !meta.mediaId) {
        return jsonResponse({ error: "r2_storage_not_configured" }, 500, this.env);
      }
      await this.env.BOARD_MEDIA_BUCKET.put(getBoardMediaR2ChunkKey(meta.mediaId, index), bytes);
    } else {
      await this.state.storage.put(getBoardMediaUploadChunkKey(uploadId, index), bytes);
    }
    const uploadedSet = new Set(meta.uploadedChunks.map((value) => Math.floor(Number(value))).filter((value) => Number.isInteger(value)));
    uploadedSet.add(index);
    const uploadedChunks = [...uploadedSet].sort((left, right) => left - right);
    await this.state.storage.put(getBoardMediaUploadKey(uploadId), { ...meta, uploadedChunks });
    return jsonResponse({ ok: true, index, uploadedChunks: uploadedChunks.length, chunkCount: meta.chunkCount }, 200, this.env);
  }

  async completeMediaUpload(request, uploadId) {
    const meta = await this.readMediaUpload(uploadId);
    if (!meta) return jsonResponse({ error: "upload_not_found" }, 404, this.env);
    if (!await this.canManageMediaUpload(request, meta)) return jsonResponse({ error: "upload_owner_required" }, 403, this.env);
    if (Date.now() - meta.createdAt > BOARD_MEDIA_UPLOAD_MAX_AGE_MS) {
      await this.deleteMediaUpload(uploadId, meta);
      return jsonResponse({ error: "upload_expired" }, 410, this.env);
    }
    if (meta.storage === "r2" && (!hasBoardMediaR2(this.env) || !meta.mediaId)) {
      return jsonResponse({ error: "r2_storage_not_configured" }, 500, this.env);
    }
    const readChunkSize = async (index) => (meta.storage === "r2"
      ? Math.max(0, Math.floor(Number((await this.env.BOARD_MEDIA_BUCKET.head(getBoardMediaR2ChunkKey(meta.mediaId, index)))?.size) || 0))
      : ((await this.state.storage.get(getBoardMediaUploadChunkKey(uploadId, index)))?.byteLength || 0));
    const actualSizes = [];
    if (meta.storage === "r2") {
      actualSizes.push(...await Promise.all(Array.from({ length: meta.chunkCount }, (_, index) => readChunkSize(index))));
    } else {
      for (let index = 0; index < meta.chunkCount; index += 1) {
        actualSizes.push(await readChunkSize(index));
      }
    }
    for (let index = 0; index < meta.chunkCount; index += 1) {
      const actualSize = actualSizes[index] || 0;
      const expectedSize = this.expectedMediaUploadChunkSize(meta, index);
      if (actualSize !== expectedSize) {
        return jsonResponse({ error: "missing_media_chunk", index, expectedSize, actualSize }, 400, this.env);
      }
    }

    const id = meta.mediaId || `media-${Date.now()}-${crypto.randomUUID().slice(0, 12)}`;
    if (meta.storage !== "r2") {
      for (let index = 0; index < meta.chunkCount; index += 1) {
        const chunk = await this.state.storage.get(getBoardMediaUploadChunkKey(uploadId, index));
        await this.state.storage.put(getBoardMediaChunkKey(id, index), chunk);
      }
    }
    await this.state.storage.put(getBoardMediaKey(id), {
      contentType: meta.contentType,
      fileName: meta.fileName,
      createdAt: Date.now(),
      size: meta.size,
      chunkSize: meta.chunkSize,
      chunkCount: meta.chunkCount,
      storage: meta.storage,
    });
    await this.deleteMediaUpload(uploadId, meta, { deleteChunks: meta.storage !== "r2" });
    const url = new URL(request.url);
    url.pathname = `/api/board/media/${id}`;
    url.search = "";
    return jsonResponse({ id, url: url.toString(), contentType: meta.contentType, fileName: meta.fileName, size: meta.size }, 201, this.env);
  }

  async handleLoginRequest(request) {
    let body = {};
    try {
      body = await request.json();
    } catch (_error) {
      return jsonResponse({ error: "invalid_json" }, 400, this.env);
    }

    const authResponse = await this.checkAdminPassword(request, body?.password || "");
    if (authResponse) return authResponse;
    const token = await createSessionToken(this.env);
    const headers = new Headers(jsonResponse({ ok: true }, 200, this.env).headers);
    appendSessionCookies(headers, token);
    return new Response(JSON.stringify(sessionPayload(token)), { status: 200, headers });
  }

  async handleEmailOtpRequest(request) {
    if (!isEmailLoginConfigured(this.env)) {
      return jsonResponse({ error: "email_login_not_configured" }, 503, this.env);
    }

    let body = {};
    try {
      body = await request.json();
    } catch (_error) {
      return jsonResponse({ error: "invalid_json" }, 400, this.env);
    }
    const requestedEmail = normalizeEmailAddress(body.email);
    const ownerRecipient = getAllowedEmailLoginDestination(requestedEmail, this.env);
    const approvedMember = (await this.readMembers()).find(
      (member) => member.email === requestedEmail && member.status === "active"
    );
    const recipient = ownerRecipient || approvedMember?.email || "";
    const role = ownerRecipient ? "admin" : (approvedMember ? "member" : "");
    const subject = ownerRecipient ? "owner" : (approvedMember?.id || "");

    const now = Date.now();
    const clientIpHash = await sha256Hex(getForwardedLoginClientIp(request));
    const rateKey = `${EMAIL_OTP_RATE_KEY_PREFIX}${clientIpHash}`;
    const rateDenied = await this.reserveEmailOtpSend(rateKey, EMAIL_OTP_GLOBAL_RATE_KEY);
    if (rateDenied) return rateDenied;

    const requestId = crypto.randomUUID();
    const sentAt = Date.now();
    const expiresAt = sentAt + EMAIL_OTP_TTL_MS;
    const currentKey = await getEmailOtpCurrentKey(recipient || requestedEmail || requestId, "login");
    const previousRequestId = String(await this.state.storage.get(currentKey) || "");
    const code = generateEmailOtpCode();

    if (recipient) {
      try {
        await sendEmailOtp(code, requestId, recipient, this.env);
      } catch (error) {
        return jsonResponse({
          error: error instanceof Error ? error.message : "email_send_failed",
        }, 503, this.env);
      }
    }

    if (previousRequestId) {
      await this.state.storage.delete(`${EMAIL_OTP_KEY_PREFIX}${previousRequestId}`);
    }
    await this.state.storage.put(`${EMAIL_OTP_KEY_PREFIX}${requestId}`, {
      codeHash: await getEmailOtpHash(requestId, code, this.env),
      expiresAt,
      attempts: 0,
      currentKey,
      purpose: "login",
      role,
      subject,
    });
    await this.state.storage.put(currentKey, requestId);

    return jsonResponse({
      ok: true,
      requestId,
      expiresAt,
      maskedEmail: maskEmailAddress(requestedEmail),
    }, 200, this.env);
  }

  async handleEmailOtpVerify(request) {
    if (!isEmailLoginConfigured(this.env)) {
      return jsonResponse({ error: "email_login_not_configured" }, 503, this.env);
    }

    let body = {};
    try {
      body = await request.json();
    } catch (_error) {
      return jsonResponse({ error: "invalid_json" }, 400, this.env);
    }
    const requestId = String(body.requestId || "").trim();
    const code = String(body.code || "").trim();
    if (!/^[0-9a-f-]{36}$/i.test(requestId) || !/^\d{6}$/.test(code)) {
      return jsonResponse({ error: "invalid_email_otp" }, 401, this.env);
    }

    const consumed = await this.consumeEmailOtp(requestId, code, "login");
    if (consumed.error) return jsonResponse(consumed, 401, this.env);
    const { record } = consumed;
    if (record.role === "member") {
      const result = await this.mutateMembers(members => {
        const member = members.find(item => item.id === record.subject && item.status === "active");
        if (!member) return { error: "member_not_approved" };
        member.lastLoginAt = Date.now();
        member.updatedAt = Date.now();
        return { member };
      });
      if (result.error) return jsonResponse({ error: result.error }, 403, this.env);
      const { member } = result;
      record.authVersion = member.authVersion;
      record.boardReadApproved = member.boardReadApproved === true;
      record.boardWriteApproved = member.boardWriteApproved === true;
    }
    const claims = {
      role: record.role,
      subject: record.subject,
      authVersion: record.authVersion,
      boardReadApproved: record.role === "admin" || record.boardReadApproved === true,
      boardWriteApproved: record.role === "admin" || record.boardWriteApproved === true,
    };
    const token = await createSessionToken(this.env, claims);
    const headers = new Headers(jsonResponse({ ok: true }, 200, this.env).headers);
    appendSessionCookies(headers, token);
    return new Response(JSON.stringify(sessionPayload(token, claims)), { status: 200, headers });
  }

  async handleMemberSignupRequest(request) {
    if (!isMemberRegistrationEnabled(this.env)) {
      return jsonResponse({ error: "member_registration_not_configured" }, 503, this.env);
    }
    let body = {};
    try {
      body = await request.json();
    } catch (_error) {
      return jsonResponse({ error: "invalid_json" }, 400, this.env);
    }
    const email = normalizeEmailAddress(body.email);
    const password = String(body.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return jsonResponse({ error: "invalid_email_destination" }, 400, this.env);
    }
    const passwordError = getMemberPasswordError(password);
    if (passwordError) return jsonResponse({ error: passwordError }, 400, this.env);

    const now = Date.now();
    const clientIpHash = await sha256Hex(getForwardedLoginClientIp(request));
    const rateKey = `${MEMBER_SIGNUP_RATE_KEY_PREFIX}${clientIpHash}`;
    const rate = {
      windowStartedAt: 0,
      count: 0,
      lastRequestedAt: 0,
      ...((await this.state.storage.get(rateKey)) || {}),
    };
    const globalRate = {
      windowStartedAt: 0,
      count: 0,
      ...((await this.state.storage.get(MEMBER_SIGNUP_GLOBAL_RATE_KEY)) || {}),
    };
    const retryAt = Number(rate.lastRequestedAt) + MEMBER_SIGNUP_COOLDOWN_MS;
    if (retryAt > now) {
      return jsonResponse({
        error: "member_signup_rate_limited",
        retryAfterSeconds: Math.max(1, Math.ceil((retryAt - now) / 1000)),
      }, 429, this.env);
    }
    const windowStartedAt = Number(rate.windowStartedAt) || now;
    const inCurrentWindow = now - windowStartedAt < 60 * 60 * 1000;
    const hourlyCount = inCurrentWindow ? Math.max(0, Math.floor(Number(rate.count) || 0)) : 0;
    const globalWindowStartedAt = Number(globalRate.windowStartedAt) || now;
    const inGlobalWindow = now - globalWindowStartedAt < 60 * 60 * 1000;
    const globalHourlyCount = inGlobalWindow ? Math.max(0, Math.floor(Number(globalRate.count) || 0)) : 0;
    if (hourlyCount >= MEMBER_SIGNUP_HOURLY_LIMIT || globalHourlyCount >= MEMBER_SIGNUP_GLOBAL_HOURLY_LIMIT) {
      return jsonResponse({ error: "member_signup_rate_limited", retryAfterSeconds: 3600 }, 429, this.env);
    }
    await this.state.storage.put(rateKey, {
      windowStartedAt: inCurrentWindow ? windowStartedAt : now,
      count: hourlyCount + 1,
      lastRequestedAt: now,
    });
    await this.state.storage.put(MEMBER_SIGNUP_GLOBAL_RATE_KEY, {
      windowStartedAt: inGlobalWindow ? globalWindowStartedAt : now,
      count: globalHourlyCount + 1,
    });

    const passwordCredentials = await createMemberPasswordCredentials(password);
    const emailHash = await sha256Hex(email);
    const isOwnerAccount = Boolean(getAllowedEmailLoginDestination(email, this.env));
    await this.mutateMembers(members => {
      if (members.some(item => item.email === email) || isOwnerAccount || members.length >= MEMBER_MAX_ITEMS) return {};
      members.push(normalizeMemberRecord({
        id: crypto.randomUUID(),
        email,
        emailHash,
        ...passwordCredentials,
        authVersion: 1,
        status: "pending",
        requestedAt: now,
        emailVerifiedAt: 0,
        updatedAt: now,
      }));
      return {};
    });

    // Always return the same response so this endpoint cannot be used to enumerate accounts.
    return jsonResponse({ ok: true, status: "pending" }, 200, this.env);
  }

  async handleSignupOtpRequest(request) {
    if (!isMemberEmailDeliveryConfigured(this.env)) {
      return jsonResponse({ error: "member_registration_not_configured" }, 503, this.env);
    }
    let body = {};
    try {
      body = await request.json();
    } catch (_error) {
      return jsonResponse({ error: "invalid_json" }, 400, this.env);
    }
    const email = normalizeEmailAddress(body.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return jsonResponse({ error: "invalid_email_destination" }, 400, this.env);
    }

    const now = Date.now();
    const clientIpHash = await sha256Hex(getForwardedLoginClientIp(request));
    const emailHash = await sha256Hex(email);
    const rateKey = `${EMAIL_OTP_RATE_KEY_PREFIX}signup:${clientIpHash}:${emailHash}`;
    const rateDenied = await this.reserveEmailOtpSend(rateKey, EMAIL_OTP_SIGNUP_GLOBAL_RATE_KEY);
    if (rateDenied) return rateDenied;

    const requestId = crypto.randomUUID();
    const sentAt = Date.now();
    const expiresAt = sentAt + EMAIL_OTP_TTL_MS;
    const currentKey = await getEmailOtpCurrentKey(email, "signup");
    const previousRequestId = String(await this.state.storage.get(currentKey) || "");
    const code = generateEmailOtpCode();
    const ownerAccount = Boolean(getAllowedEmailLoginDestination(email, this.env));
    try {
      await sendSignupEmailOtp(code, requestId, email, this.env);
    } catch (error) {
      return jsonResponse({ error: error instanceof Error ? error.message : "email_send_failed" }, 503, this.env);
    }

    if (previousRequestId) await this.state.storage.delete(`${EMAIL_OTP_KEY_PREFIX}${previousRequestId}`);
    await this.state.storage.put(`${EMAIL_OTP_KEY_PREFIX}${requestId}`, {
      codeHash: await getEmailOtpHash(requestId, code, this.env),
      expiresAt,
      attempts: 0,
      currentKey,
      purpose: "signup",
      email,
      emailHash,
      ownerAccount,
    });
    await this.state.storage.put(currentKey, requestId);
    return jsonResponse({
      ok: true,
      requestId,
      expiresAt,
      maskedEmail: maskEmailAddress(email),
    }, 200, this.env);
  }

  async handleSignupOtpVerify(request) {
    if (!isMemberEmailDeliveryConfigured(this.env)) {
      return jsonResponse({ error: "member_registration_not_configured" }, 503, this.env);
    }
    let body = {};
    try {
      body = await request.json();
    } catch (_error) {
      return jsonResponse({ error: "invalid_json" }, 400, this.env);
    }
    const requestId = String(body.requestId || "").trim();
    const code = String(body.code || "").trim();
    const password = String(body.password || "");
    if (!/^[0-9a-f-]{36}$/i.test(requestId) || !/^\d{6}$/.test(code)) {
      return jsonResponse({ error: "invalid_email_otp" }, 401, this.env);
    }
    const passwordError = getMemberPasswordError(password);
    if (passwordError) return jsonResponse({ error: passwordError }, 400, this.env);
    const consumed = await this.consumeEmailOtp(requestId, code, "signup");
    if (consumed.error) return jsonResponse(consumed, 401, this.env);
    const { record } = consumed;
    if (record.ownerAccount) {
      return jsonResponse({ ok: true, status: "owner" }, 200, this.env);
    }
    const passwordCredentials = await createMemberPasswordCredentials(password);
    const emailHash = record.emailHash || await sha256Hex(record.email);
    const now = Date.now();
    const result = await this.mutateMembers(members => {
      let member = members.find((item) => item.email === record.email);
      if (!member) {
        member = normalizeMemberRecord({
          id: crypto.randomUUID(),
          email: record.email,
          emailHash,
          ...passwordCredentials,
          authVersion: 1,
          status: "pending",
          requestedAt: now,
          emailVerifiedAt: now,
          updatedAt: now,
        });
        members.push(member);
      } else if (member.status !== "active" && member.status !== "revoked") {
        member.status = "pending";
        member.requestedAt = now;
        member.emailVerifiedAt = now;
        member.updatedAt = now;
        member.rejectedAt = 0;
        Object.assign(member, passwordCredentials);
        member.authVersion = Math.max(1, member.authVersion + 1);
      }
      return { member };
    });
    const { member } = result;

    if (member.status === "pending") {
      await Promise.all(getEmailLoginDestinations(this.env).map((recipient, index) =>
        sendMemberEmail({
          recipient,
          subject: "ComaCap membership approval requested",
          text: `A verified signup request is waiting for approval.\n\nApplicant: ${member.email}\n\nOpen the ComaCap admin panel to approve or reject this request.`,
          idempotencyKey: `coin-member-request-${member.id}-${member.requestedAt}-${index}`,
        }, this.env).catch((error) => console.error("member_admin_notification_failed", error))
      ));
    }
    return jsonResponse({ ok: true, status: member.status }, 200, this.env);
  }

  async handleMemberPasswordLogin(request) {
    let body = {};
    try {
      body = await request.json();
    } catch (_error) {
      return jsonResponse({ error: "invalid_json" }, 400, this.env);
    }
    const email = normalizeEmailAddress(body.email);
    const password = String(body.password || "");
    const safePassword = textEncoder().encode(password).byteLength <= 256 ? password : "";
    const clientIpHash = await sha256Hex(getForwardedLoginClientIp(request));
    const emailHash = await sha256Hex(email || "invalid");
    const attemptKey = `${MEMBER_PASSWORD_ATTEMPT_KEY_PREFIX}${clientIpHash}:${emailHash}`;
    const now = Date.now();
    const attempt = normalizeLoginAttemptRecord(await this.state.storage.get(attemptKey));
    if (attempt.lockedUntil > now) return loginLockedResponse(attempt, this.env);

    const members = await this.readMembers();
    const member = members.find((item) => item.email === email);
    const fakeMember = {
      passwordSalt: (await sha256Hex(`missing:${email}`)).slice(0, 32),
      passwordHash: "0".repeat(64),
      passwordIterations: MEMBER_PASSWORD_ITERATIONS,
    };
    const passwordValid = await verifyMemberPassword(safePassword, member || fakeMember);
    const loginValid = Boolean(
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      && member?.status === "active"
      && passwordValid
    );
    const upgraded = loginValid && member.passwordIterations < MEMBER_PASSWORD_ITERATIONS
      ? await createMemberPasswordCredentials(password, { validate: false }) : null;
    const result = await this.state.storage.transaction(async storage => {
      const at = Date.now();
      let currentAttempt = normalizeLoginAttemptRecord(await storage.get(attemptKey));
      if (currentAttempt.lockedUntil > at) return { locked: currentAttempt };
      if (currentAttempt.lockedUntil) currentAttempt = normalizeLoginAttemptRecord(null);
      const currentMembers = await this.readMembers(storage);
      const current = currentMembers.find(item => item.id === member?.id && item.email === email);
      const unchanged = current && current.status === "active" && current.authVersion === member.authVersion
        && current.passwordHash === member.passwordHash && current.passwordSalt === member.passwordSalt
        && current.passwordIterations === member.passwordIterations;
      if (!loginValid || !unchanged) {
        const failures = Math.min(LOGIN_FAILURE_LIMIT, currentAttempt.failures + 1);
        const nextAttempt = {
          failures,
          lockedUntil: failures >= LOGIN_FAILURE_LIMIT ? at + LOGIN_LOCK_MS : 0,
          updatedAt: at,
        };
        await storage.put(attemptKey, nextAttempt);
        return nextAttempt.lockedUntil > at ? { locked: nextAttempt } : { error: "invalid_member_credentials", remainingAttempts: Math.max(0, LOGIN_FAILURE_LIMIT - failures) };
      }
      await storage.delete(attemptKey);
      if (upgraded) Object.assign(current, upgraded);
      current.lastLoginAt = at;
      current.updatedAt = at;
      await this.writeMembers(currentMembers, storage);
      return { member: current };
    });
    if (result.locked) return loginLockedResponse(result.locked, this.env);
    if (result.error) return jsonResponse(result, 401, this.env);
    const authenticated = result.member;
    const claims = {
      role: "member",
      subject: authenticated.id,
      authVersion: authenticated.authVersion,
      boardReadApproved: authenticated.boardReadApproved === true,
      boardWriteApproved: authenticated.boardWriteApproved === true,
    };
    const token = await createSessionToken(this.env, claims);
    const headers = new Headers(jsonResponse({ ok: true }, 200, this.env).headers);
    appendSessionCookies(headers, token);
    return new Response(JSON.stringify(sessionPayload(token, claims)), { status: 200, headers });
  }

  async handleMemberPasswordResetRequest(request) {
    if (!isMemberEmailDeliveryConfigured(this.env)) {
      return jsonResponse({ error: "member_registration_not_configured" }, 503, this.env);
    }
    let body = {};
    try {
      body = await request.json();
    } catch (_error) {
      return jsonResponse({ error: "invalid_json" }, 400, this.env);
    }
    const email = normalizeEmailAddress(body.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return jsonResponse({ error: "invalid_email_destination" }, 400, this.env);
    }
    const now = Date.now();
    const emailHash = await sha256Hex(email);
    const clientIpHash = await sha256Hex(getForwardedLoginClientIp(request));
    const rateKey = `${EMAIL_OTP_RATE_KEY_PREFIX}password-reset:${clientIpHash}:${emailHash}`;
    const rateDenied = await this.reserveEmailOtpSend(rateKey, MEMBER_PASSWORD_RESET_GLOBAL_RATE_KEY);
    if (rateDenied) return rateDenied;

    const requestId = crypto.randomUUID();
    const expiresAt = now + MEMBER_PASSWORD_RESET_TTL_MS;
    const member = (await this.readMembers()).find((item) => item.email === email && item.status === "active");
    if (member) {
      const currentKey = await getEmailOtpCurrentKey(email, "password-reset");
      const previousRequestId = String(await this.state.storage.get(currentKey) || "");
      if (previousRequestId) await this.state.storage.delete(`${MEMBER_PASSWORD_RESET_KEY_PREFIX}${previousRequestId}`);
      const code = generateEmailOtpCode();
      try {
        await sendPasswordResetOtp(code, requestId, email, this.env);
      } catch (error) {
        return jsonResponse({ error: error instanceof Error ? error.message : "email_send_failed" }, 503, this.env);
      }
      await this.state.storage.put(`${MEMBER_PASSWORD_RESET_KEY_PREFIX}${requestId}`, {
        memberId: member.id,
        email,
        codeHash: await getEmailOtpHash(requestId, code, this.env),
        expiresAt,
        attempts: 0,
        currentKey,
      });
      await this.state.storage.put(currentKey, requestId);
    }
    return jsonResponse({ ok: true, requestId, expiresAt, maskedEmail: maskEmailAddress(email) }, 200, this.env);
  }

  async handleMemberPasswordResetConfirm(request) {
    let body = {};
    try {
      body = await request.json();
    } catch (_error) {
      return jsonResponse({ error: "invalid_json" }, 400, this.env);
    }
    const requestId = String(body.requestId || "").trim();
    const code = String(body.code || "").trim();
    const newPassword = String(body.newPassword || "");
    if (!/^[0-9a-f-]{36}$/i.test(requestId) || !/^\d{6}$/.test(code)) {
      return jsonResponse({ error: "invalid_password_reset" }, 401, this.env);
    }
    const passwordError = getMemberPasswordError(newPassword);
    if (passwordError) return jsonResponse({ error: passwordError }, 400, this.env);
    const consumed = await this.consumeEmailOtp(requestId, code, "password-reset");
    if (consumed.error) return jsonResponse(consumed, 401, this.env);
    const { record } = consumed, credentials = await createMemberPasswordCredentials(newPassword);
    const result = await this.mutateMembers(members => {
      const member = members.find(item => item.id === record.memberId && item.email === record.email && item.status === "active" && item.authVersion === record.authVersion);
      if (!member) return { error: "invalid_password_reset" };
      Object.assign(member, credentials);
      member.authVersion++;
      member.updatedAt = Date.now();
      return {};
    });
    if (result.error) return jsonResponse({ error: result.error }, 401, this.env);
    return jsonResponse({ ok: true }, 200, this.env);
  }

  async handleMembersAdmin(request, url) {
    const body = await parseJsonBody(request);
    const authResponse = await this.requireAdminAuth(request, body);
    if (authResponse) return authResponse;
    const action = decodeURIComponent(url.pathname.replace(/^\/api\/admin\/members\/?/, "")) || "list";
    if (action === "list") {
      const members = await this.readMembers();
      return jsonResponse({ members: members.map(publicAdminMember).filter(Boolean) }, 200, this.env);
    }
    const memberId = String(body?.memberId || "").trim();
    const now = Date.now();
    const result = await this.mutateMembers(members => {
      const member = members.find((item) => item.id === memberId);
      if (!member) return { error: "member_not_found", status: 404 };
      if (action === "approve" || action === "restore") {
        if (!member.passwordSalt || !member.passwordHash) {
          return { error: "member_password_not_set", status: 409 };
        }
        member.status = "active";
        member.approvedAt = now;
        member.rejectedAt = 0;
        member.revokedAt = 0;
        member.boardReadApproved = true;
        member.boardWriteApproved = false;
        member.boardWriteApprovedAt = 0;
      } else if (action === "board-approve") {
        if (member.status !== "active") {
          return { error: "member_not_active", status: 409 };
        }
        member.boardReadApproved = true;
      } else if (action === "board-revoke") {
        member.boardReadApproved = false;
        member.boardWriteApproved = false;
        member.boardWriteApprovedAt = 0;
      } else if (action === "board-write-approve") {
        if (member.status !== "active" || !member.boardReadApproved) {
          return { error: "board_access_approval_required", status: 409 };
        }
        member.boardWriteApproved = true;
        member.boardWriteApprovedAt = now;
      } else if (action === "board-write-revoke") {
        member.boardWriteApproved = false;
        member.boardWriteApprovedAt = 0;
      } else if (action === "reject") {
        member.status = "rejected";
        member.rejectedAt = now;
        member.boardReadApproved = false;
        member.boardWriteApproved = false;
        member.boardWriteApprovedAt = 0;
      } else if (action === "revoke") {
        member.status = "revoked";
        member.revokedAt = now;
        member.boardReadApproved = false;
        member.boardWriteApproved = false;
        member.boardWriteApprovedAt = 0;
      } else if (action === "delete") {
        members.splice(members.indexOf(member), 1);
        return { deleted: true };
      } else {
        return { error: "invalid_member_action", status: 400 };
      }
      member.updatedAt = now;
      return { member };
    });
    if (result.error) return jsonResponse({ error: result.error }, result.status, this.env);
    const { members, member } = result;
    if (result.deleted) return jsonResponse({ ok: true, members: members.map(publicAdminMember).filter(Boolean) }, 200, this.env);
    const boardStatusMessages = {
      "board-approve": ["board read access approved", "You can now read the board and download attachments. Posting requires separate administrator approval."],
      "board-revoke": ["board access revoked", "Your board access has been revoked. Your site membership remains active."],
      "board-write-approve": ["board writing approved", "You can now create posts and comments and manage your own content. Members may create up to 3 posts per day, resetting at midnight Korea time."],
      "board-write-revoke": ["board writing revoked", "Your board writing permission has been revoked. You can still read the board and download attachments."],
    };
    const statusText = boardStatusMessages[action]?.[0] || (member.status === "active" ? "approved" : member.status);
    let emailSent = null;
    if (isMemberEmailDeliveryConfigured(this.env)) {
      emailSent = true;
      try {
        await sendMemberEmail({
          recipient: member.email,
          subject: `ComaCap membership ${statusText}`,
          text: boardStatusMessages[action]?.[1] || (member.status === "active"
                ? "Your ComaCap membership has been approved. You can now log in, read the board, and download attachments. Creating posts, comments, and uploads requires separate administrator approval."
                : `Your ComaCap membership status is now ${member.status}.`),
          idempotencyKey: `coin-member-${action}-${member.id}-${now}`,
        }, this.env);
      } catch (error) {
        emailSent = false;
        console.error("member_status_email_failed", error);
      }
    }
    return jsonResponse({
      ok: true,
      emailSent,
      members: members.map(publicAdminMember).filter(Boolean),
    }, 200, this.env);
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (!["GET", "HEAD"].includes(request.method) && (path === "/api/board/posts" || path.startsWith("/api/board/posts/"))) {
      // Posts share one storage record; serialize read-modify-write requests.
      const operation = this.boardPostsOperation.catch(() => {}).then(() => this.handleRequest(request));
      this.boardPostsOperation = operation.catch(() => {});
      return operation;
    }
    return this.handleRequest(request);
  }

  async handleRequest(request) {
    const url = new URL(request.url);
    if (/^\/api\/native-alerts\/(pair|device|status|history|receipt|update|apk|unlink)$/.test(url.pathname)) {
      const response = await handleNativeDevice(this.state.storage, this.env, request);
      if (request.method === 'POST' && !url.pathname.endsWith('/receipt') && response.ok) {
        const sync = this.fastNotices.sync({ background: true }).catch(() => {});
        if (this.state.waitUntil) this.state.waitUntil(sync);
      }
      return response;
    }
    if (request.method === 'POST' && /^\/api\/admin\/native-alerts\/(status|configure|pair|revoke|test)$/.test(url.pathname)) {
      const access = await this.requireActiveAuth(request);
      if (access) return access;
      const body = await parseJsonBody(request);
      if (typeof body?.adminPassword !== 'string' || !body.adminPassword) return jsonResponse({ error: 'auth_required' }, 401, this.env);
      const denied = await this.checkAdminPassword(request, body.adminPassword);
      if (denied) return denied;
      try {
        const result = await manageNativeAlerts(this.state.storage, this.env, url.pathname.split('/').at(-1), body);
        if (url.pathname.endsWith('/revoke')) { const sync = this.fastNotices.sync({ background: true }).catch(() => {}); if (this.state.waitUntil) this.state.waitUntil(sync); }
        if (url.pathname.endsWith('/test')) this.scheduleNativeDelivery();
        return jsonResponse(result, 200, this.env);
      } catch (error) { return jsonResponse({ error: error.native ? error.message : 'native_configuration_invalid' }, 400, this.env); }
    }
    const postId = decodeURIComponent(url.pathname.replace(/^\/api\/board\/posts\/?/, ""));

    if (request.method === "POST" && url.hostname === "board-store" && url.pathname === "/internal/coin-news-warm") {
      const [news, telegram] = await Promise.allSettled([this.refreshNewsStore(), this.refreshTelegramIssues()]);
      await this.repairTelegramArchive();
      await this.repairTelegramMatching();
      const result = news.status === "fulfilled" ? news.value : null;
      return jsonResponse({ ok: Boolean(result && !result.stale && result.coinNewsSynced === true
        && telegram.status === "fulfilled" && telegram.value.ok), fetchedAt: result?.store?.fetchedAt || 0,
        telegramSynced: telegram.status === "fulfilled" && telegram.value.ok }, 200, this.env);
    }

    if (request.method === "POST" && url.hostname === "board-store" && url.pathname === "/internal/comparison-fx-warm") {
      const fx = await this.readComparisonFx();
      return jsonResponse({ ok: comparisonFxUsable(fx) && !fx.stale, source: fx.source, asOf: fx.asOf }, 200, this.env);
    }

    if (request.method === "POST" && url.hostname === "board-store" && url.pathname === "/internal/chain-monitor-warm") {
      const value = await this.refreshChainMonitor();
      return jsonResponse({ ok: true, checkedAt: value.checkedAt, errors: value.errors }, 200, this.env);
    }
    if (request.method === "POST" && url.hostname === "board-store" && url.pathname === "/internal/exchange-alerts-warm") {
      this.scheduleNativeDelivery(true);
      await this.refreshExchangeAlerts();
      return jsonResponse({ ok: true }, 200, this.env);
    }
    if (request.method === "POST" && url.hostname === "board-store" && url.pathname === "/internal/chain-probe-batch") {
      const body = await parseJsonBody(request);
      const now = Date.now(), deadlineAt = body?.deadlineAt ?? now + 20000;
      if (!Number.isFinite(body?.at) || Math.abs(now - body.at) > 300000
        || !Number.isFinite(deadlineAt) || deadlineAt > now + 60000) return jsonResponse({ error: "invalid_probe_clock" }, 400, this.env);
      try { return jsonResponse(await probeChainMonitorBatch(body.ids, body.previous || {}, fetch, body.at, deadlineAt), 200, this.env); }
      catch { return jsonResponse({ error: "invalid_probe_batch" }, 400, this.env); }
    }

    if (request.method === "POST" && url.hostname === "board-store" && url.pathname === "/internal/telegram-catchup") {
      const result = await this.refreshTelegramIssues(true);
      await this.repairTelegramArchive();
      await this.repairTelegramMatching();
      return jsonResponse({ ok: result.ok }, 200, this.env);
    }

    if (
      request.method === "POST"
      && url.pathname === "/internal/backup"
      && request.headers.get("X-Internal-Backup") === "scheduled-v1"
    ) {
      const requestedTime = Math.floor(Number(request.headers.get("X-Backup-Time")) || Date.now());
      return this.createDailyBackup(Math.max(0, requestedTime));
    }

    if (request.method === "POST" && url.pathname === "/api/login") {
      return this.handleLoginRequest(request);
    }
    if (request.method === "POST" && url.pathname === "/api/logout") {
      return this.handleLogoutRequest(request);
    }
    if (request.method === "POST" && url.pathname === "/api/admin/verify") {
      const body = await parseJsonOrPlainPasswordBody(request);
      const password = body?.adminPassword || body?.password || "";
      if (!password) return jsonResponse({ error: "auth_required" }, 401, this.env);
      return await this.checkAdminPassword(request, password) || jsonResponse({ ok: true }, 200, this.env);
    }
    if (request.method === "POST" && url.pathname === "/api/login/email/request") {
      return this.handleEmailOtpRequest(request);
    }
    if (request.method === "POST" && url.pathname === "/api/login/email/verify") {
      return this.handleEmailOtpVerify(request);
    }
    if (request.method === "POST" && url.pathname === "/api/login/member/password") {
      return this.handleMemberPasswordLogin(request);
    }
    if (request.method === "POST" && url.pathname === "/api/member/password/reset/request") {
      return this.handleMemberPasswordResetRequest(request);
    }
    if (request.method === "POST" && url.pathname === "/api/member/password/reset/confirm") {
      return this.handleMemberPasswordResetConfirm(request);
    }
    if (request.method === "POST" && url.pathname === "/api/signup/request") {
      return this.handleMemberSignupRequest(request);
    }
    if (request.method === "GET" && url.pathname === "/api/session") {
      return this.handleSessionRequest(request);
    }
    if (request.method === "POST" && url.pathname === "/api/session/extend") {
      return this.handleSessionExtendRequest(request);
    }
    if (request.method === "GET" && url.pathname === "/api/session/check") {
      const claims = await this.getActiveSessionClaims(request);
      return claims
        ? jsonResponse({ ok: true, role: claims.role, boardReadApproved: claims.boardReadApproved === true, boardWriteApproved: claims.boardWriteApproved === true }, 200, this.env)
        : jsonResponse({ error: "auth_required" }, 401, this.env);
    }
    if (request.method === "POST" && url.pathname.startsWith("/api/admin/members")) {
      return this.handleMembersAdmin(request, url);
    }

    if (
      request.method === "GET"
      && url.pathname === "/api/market-data"
      && request.headers.get("X-Market-Data-Sync") === "1"
    ) {
      if (url.searchParams.has("probeComparison")) return this.probeComparisonSource(url.searchParams.get("probeComparison"), url.searchParams.get("testSymbol") || "");
      return this.recordApiResponse(await this.handleMarketDataRequest(request, url, true));
    }

    if (request.method === "POST" && url.pathname === "/api/market-data") {
      if (request.headers.get("X-Market-Data-Sync") !== "1") {
        return jsonResponse({ error: "market_data_sync_required" }, 403, this.env);
      }
      if (url.searchParams.get("exchangeNotices") === "1") {
        let relay;
        try { relay = normalizeBinanceNoticeRelay(await parseJsonBody(request)); }
        catch { return jsonResponse({ error: "invalid_exchange_notice_relay" }, 400, this.env); }
        await this.state.storage.transaction(async tx => {
          const old = await tx.get("chain-alert-exchange-relay-v1") || { version: 1, sources: {} };
          const sources = { ...old.sources };
          for (const [source, row] of Object.entries(relay.sources)) if (row.checkedAt > (sources[source]?.checkedAt || 0)) sources[source] = row;
          await tx.put("chain-alert-exchange-relay-v1", { version: 1, sources });
        });
        await this.refreshExchangeAlerts();
        return jsonResponse({ ok: true, accepted: Object.keys(relay.sources) }, 200, this.env);
      }
      if (url.searchParams.get("comparisonHealth") === "1") return this.writeComparisonHealth(request);
      return this.writeMarketData(request);
    }

    if (request.method === "POST" && url.pathname === "/api/usage/stats") {
      const body = await parseJsonOrPlainPasswordBody(request);
      const authResponse = await this.requireAdminAuth(request, body);
      if (authResponse) return authResponse;
      return this.recordApiResponse(
        jsonResponse({ usage: publicUsageStats(await this.readUsageStats()) }, 200, this.env)
      );
    }

    if (request.method === "POST" && /^\/api\/admin\/chain-alerts\/(status|setup|connect|test|enabled|clear|upbit-key|upbit-clear)$/.test(url.pathname)) {
      const access = await this.requireActiveAuth(request);
      if (access) return access;
      const body = await parseJsonBody(request);
      if (typeof body?.adminPassword !== "string" || !body.adminPassword) return jsonResponse({ error: "auth_required" }, 401, this.env);
      const denied = await this.checkAdminPassword(request, body.adminPassword);
      if (denied) return denied;
      try {
        const action = url.pathname.split("/").at(-1);
        if (action.startsWith("upbit-")) await manageUpbitNoticeKey(this.state.storage, this.env, action, body);
        else await manageChainAlerts(this.state.storage, this.env, action, body);
        await this.fastNotices.sync();
        return jsonResponse({ ...await chainAlertStatus(this.state.storage), fastNotices: this.fastNotices.status() }, 200, this.env);
      } catch (error) { return jsonResponse({ error: /^(telegram_[a-z_]+|upbit_key_[a-z_]+|alert_secret_unavailable)$/.test(error.message) ? error.message : "telegram_unavailable" }, 400, this.env); }
    }

    if (isProtectedContentPath(url)) {
      const authResponse = await this.requireActiveAuth(request);
      if (authResponse) return authResponse;
    }
    if (isBoardAccessPath(url)) {
      const access = await this.getBoardAccessClaims(request);
      if (access.response) return access.response;
      const isViewCount = request.method === "POST" && /^\/api\/board\/posts\/[^/]+\/view$/.test(url.pathname);
      if (!["GET", "HEAD"].includes(request.method) && !isViewCount) {
        const writeAccess = await this.getBoardWriteClaims(request);
        if (writeAccess.response) return writeAccess.response;
      }
    }

    if (url.pathname === "/api/screen-settings") {
      if (request.method === "GET") {
        return this.recordApiResponse(jsonResponse(await this.readScreenSettingsRecord(), 200, this.env));
      }
      if (request.method === "PUT" || request.method === "POST") {
        const body = await parseJsonBody(request);
        const authResponse = await this.requireAdminAuth(request, body);
        if (authResponse) return authResponse;
        return jsonResponse({ settings: await this.writeScreenSettings(body?.settings || body) }, 200, this.env);
      }
    }

    if (url.pathname === "/api/audit-adjustments") return this.handleAuditAdjustments(request, url);

    if (url.pathname === "/api/coin-issues" || url.pathname.startsWith("/api/coin-issues/")) {
      return this.handleCoinIssues(request, url);
    }

    if (request.method === "GET" && url.pathname === "/api/market-data") {
      return this.recordApiResponse(await this.handleMarketDataRequest(request, url));
    }

    if (request.method === "GET" && url.pathname === "/api/coin-info") {
      return this.recordApiResponse(await this.handleCoinInfoRequest(url));
    }

    if (url.pathname === "/api/admin/refresh-history") {
      return this.recordApiResponse(await this.handleRefreshHistoryRequest(request));
    }

    if (request.method === "GET" && url.pathname === "/api/exchange-history") {
      return this.recordApiResponse(await this.handleExchangeHistoryRequest(url));
    }

    if (request.method === "GET" && url.pathname === "/api/live-prices") {
      return this.recordApiResponse(await this.handleLivePricesRequest(request, url));
    }

    if (request.method === "GET" && url.pathname === "/api/price-difference-fx") {
      return this.recordApiResponse(await this.handleComparisonFxRequest());
    }
    if (request.method === "GET" && url.pathname === "/api/price-difference-quotes") {
      return this.recordApiResponse(await this.handleComparisonQuotesRequest(url));
    }

    if (request.method === "GET" && url.pathname === "/api/coinbase-futures") {
      return this.recordApiResponse(await this.handleCoinbaseFuturesRequest());
    }
    if (request.method === "GET" && url.pathname === "/api/kucoin-spot") {
      return this.recordApiResponse(await this.handleKucoinSpotRequest(url));
    }
    if (request.method === "GET" && url.pathname === "/api/bithumb-audit") {
      return this.recordApiResponse(await this.handleBithumbAuditRequest(url));
    }

    if (request.method === "GET" && url.pathname === "/api/chain-monitor") {
      return this.recordApiResponse(await this.handleChainMonitorRequest());
    }

    if (request.method === "GET" && ["/api/l2-fees", "/api/l1-fees"].includes(url.pathname)) {
      return this.recordApiResponse(await this.handleL2FeesRequest(url.pathname === "/api/l1-fees" ? "l1" : "l2"));
    }

    if (request.method === "GET" && url.pathname === "/api/news") {
      return this.recordApiResponse(await this.handleNewsRequest(request, url));
    }

    if (request.method === "POST" && url.pathname === "/api/usage/beacon") {
      const body = await parseJsonBody(request);
      const stats = await this.recordUsageBeacon(body);
      return jsonResponse({ ok: true, usage: publicUsageStats(stats) }, 200, this.env);
    }

    if (request.method === "POST" && url.pathname === "/api/board/logs") {
      const body = await parseJsonBody(request);
      const authResponse = await this.requireAdminAuth(request, body);
      if (authResponse) return authResponse;
      return jsonResponse({ logs: await this.readAdminLogs() }, 200, this.env);
    }

    if (url.pathname === "/api/board/categories") {
      if (request.method === "GET") {
        return this.recordApiResponse(
          jsonResponse({ categories: await this.readCategories() }, 200, this.env)
        );
      }
      if (request.method === "PUT" || request.method === "POST") {
        const body = await parseJsonBody(request);
        const authResponse = await this.requireAdminAuth(request, body);
        if (authResponse) return authResponse;
        return jsonResponse({ categories: await this.writeCategories(body?.categories || []) }, 200, this.env);
      }
    }

    if (
      request.method === "POST"
      && (
        url.pathname === "/api/board/media"
        || url.pathname === "/api/board/media/uploads"
        || url.pathname.startsWith("/api/board/media/uploads/")
      )
    ) {
      const access = await this.getBoardAccessClaims(request);
      if (access.response) return access.response;
    }

    if (request.method === "POST" && url.pathname === "/api/board/media/uploads") {
      return this.createMediaUpload(request);
    }

    const mediaUploadRoute = parseBoardMediaUploadRoute(url);
    if (request.method === "POST" && mediaUploadRoute?.action === "chunk") {
      return this.withMediaUploadLock(mediaUploadRoute.uploadId, () => this.writeMediaUploadChunk(request, mediaUploadRoute.uploadId, mediaUploadRoute.index));
    }

    if (request.method === "POST" && mediaUploadRoute?.action === "complete") {
      return this.withMediaUploadLock(mediaUploadRoute.uploadId, () => this.completeMediaUpload(request, mediaUploadRoute.uploadId));
    }

    if (request.method === "POST" && url.pathname === "/api/board/media") {
      return this.writeMedia(request);
    }

    if (request.method === "GET" && url.pathname.startsWith("/api/board/media/")) {
      const id = decodeURIComponent(url.pathname.split("/").pop() || "");
      const media = await this.readMedia(id);
      if (!media) return jsonResponse({ error: "not_found" }, 404, this.env);
      const mediaSize = Math.max(0, Math.floor(Number(media.size) || Number(media.bytes?.byteLength) || 0));
      if (mediaSize) await this.recordMediaDownload(mediaSize);
      return mediaResponse(media, 200, this.env);
    }

    if (request.method === "GET" && url.pathname === "/api/board/posts") {
      return this.recordApiResponse(boardJsonResponse(await this.readPosts(), 200, this.env));
    }

    if (request.method === "POST" && url.pathname === "/api/board/posts") {
      const access = await this.getBoardWriteClaims(request);
      if (access.response) return access.response;
      const body = await parseJsonBody(request);
      const postPassword = cleanBoardText(body?.postPassword, 200);
      if (!postPassword) return jsonResponse({ error: "post_password_required" }, 400, this.env);
      if (hasUnsafeBoardHtml(body)) return jsonResponse({ error: "unsafe_html" }, 400, this.env);
      const post = normalizeBoardPost({
        ...body,
        id: `post-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
        createdAt: Date.now(),
        updatedAt: undefined,
        comments: [],
        views: 0,
        likes: 0,
        contentRevision: 1,
        authorMemberId: access.claims?.role === "member" ? access.claims.subject : "",
      });
      if (!post) return jsonResponse({ error: "invalid_post" }, 400, this.env);
      post.passwordHash = await sha256Hex(postPassword);
      const result = await this.createPostWithDailyLimit(post, access.claims);
      if (result.error) return jsonResponse(result, result.status, this.env);
      return boardJsonResponse(result.posts, 201, this.env, { post: result.post });
    }

    if (request.method === "POST" && postId && url.pathname.endsWith("/view")) {
      const id = postId.replace(/\/view$/, "");
      const posts = await this.readPosts();
      const target = posts.find((post) => post.id === id);
      if (!target) return jsonResponse({ error: "not_found" }, 404, this.env);
      target.views = Math.max(0, Math.floor(Number(target.views) || 0)) + 1;
      await this.writePosts(posts);
      return boardJsonResponse(posts, 200, this.env, { post: target });
    }

    if (request.method === "POST" && postId && url.pathname.endsWith("/verify")) {
      const access = await this.getBoardAccessClaims(request);
      if (access.response) return access.response;
      const id = postId.replace(/\/verify$/, "");
      const body = await parseJsonBody(request);
      const posts = await this.readPosts();
      const target = posts.find((post) => post.id === id);
      if (!target) return jsonResponse({ error: "not_found" }, 404, this.env);
      if (!await canManagePostWithPasswordForClaims(target, body, access.claims, this.env)) {
        return jsonResponse({ error: "invalid_password" }, 401, this.env);
      }
      return jsonResponse({ ok: true }, 200, this.env);
    }

    if (request.method === "POST" && /^\/api\/board\/posts\/[^/]+\/comments$/.test(url.pathname)) {
      const access = await this.getBoardAccessClaims(request);
      if (access.response) return access.response;
      const id = decodeURIComponent(url.pathname.split("/")[4] || "");
      const body = await parseJsonBody(request);
      const commentPassword = cleanBoardText(body?.commentPassword, 200);
      if (!commentPassword) return jsonResponse({ error: "comment_password_required" }, 400, this.env);
      const posts = await this.readPosts();
      const target = posts.find((post) => post.id === id);
      if (!target) return jsonResponse({ error: "not_found" }, 404, this.env);
      const comment = normalizeBoardComment({
        ...body,
        id: `comment-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
        createdAt: Date.now(),
        authorMemberId: access.claims?.role === "member" ? access.claims.subject : "",
      }, {
        id: `comment-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
        createdAt: Date.now(),
      });
      if (!comment) return jsonResponse({ error: "invalid_comment" }, 400, this.env);
      comment.passwordHash = await sha256Hex(commentPassword);
      target.comments = Array.isArray(target.comments) ? target.comments : [];
      target.comments.push(comment);
      target.comments = target.comments.slice(-BOARD_MAX_COMMENTS);
      target.updatedAt = Date.now();
      return boardJsonResponse(await this.writePosts(posts), 201, this.env, { post: target, comment });
    }

    if (request.method === "DELETE" && /^\/api\/board\/posts\/[^/]+\/comments\/[^/]+$/.test(url.pathname)) {
      const access = await this.getBoardAccessClaims(request);
      if (access.response) return access.response;
      const parts = url.pathname.split("/");
      const id = decodeURIComponent(parts[4] || "");
      const commentId = decodeURIComponent(parts[6] || "");
      const body = await parseJsonBody(request);
      const posts = await this.readPosts();
      const target = posts.find((post) => post.id === id);
      if (!target) return jsonResponse({ error: "not_found" }, 404, this.env);
      const comments = Array.isArray(target.comments) ? target.comments : [];
      const comment = comments.find((item) => item.id === commentId);
      if (!comment) return jsonResponse({ error: "not_found" }, 404, this.env);
      if (!await canDeleteCommentForClaims(comment, body, access.claims, this.env)) {
        return jsonResponse({ error: "invalid_password" }, 401, this.env);
      }
      const adminMode = await isAdminPassword(body?.adminPassword || "", this.env);
      target.comments = comments.filter((item) => item.id !== commentId);
      target.updatedAt = Date.now();
      const savedPosts = await this.writePosts(posts);
      await this.tryAddAdminLog({
        action: "comment_delete",
        actor: access.claims?.role === "admin" || adminMode ? "admin" : (comment.authorMemberId === access.claims?.subject ? "member" : "comment_password"),
        postId: target.id,
        title: target.title,
        category: target.category,
        commentId: comment.id,
        commentAuthor: comment.author,
        commentPreview: comment.body,
      });
      return boardJsonResponse(savedPosts, 200, this.env, { post: target, ok: true });
    }

    if (request.method === "PUT" && postId) {
      const access = await this.getBoardAccessClaims(request);
      if (access.response) return access.response;
      const body = await parseJsonBody(request);
      const posts = await this.readPosts();
      const index = posts.findIndex((post) => post.id === postId);
      if (index < 0) return jsonResponse({ error: "not_found" }, 404, this.env);
      if (!await canManagePostWithPasswordForClaims(posts[index], body, access.claims, this.env)) {
        return jsonResponse({ error: "invalid_password" }, 401, this.env);
      }
      const beforePost = posts[index];
      if (body.expectedRevision !== undefined) {
        if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1) {
          return jsonResponse({ error: "invalid_post_revision" }, 400, this.env);
        }
        if (body.expectedRevision !== beforePost.contentRevision) {
          return jsonResponse({ error: "post_conflict" }, 409, this.env);
        }
      }
      const adminMode = await isAdminPassword(body?.adminPassword || "", this.env);
      const nextPost = {
        ...beforePost,
        ...withoutPassword(body),
        id: beforePost.id,
        createdAt: beforePost.createdAt,
        views: beforePost.views,
        likes: beforePost.likes,
        comments: beforePost.comments,
        authorMemberId: beforePost.authorMemberId,
        contentRevision: beforePost.contentRevision + 1,
        passwordHash: cleanBoardText(body?.newPostPassword, 200)
          ? await sha256Hex(body.newPostPassword)
          : beforePost.passwordHash,
        updatedAt: Date.now(),
      };
      if (hasUnsafeBoardHtml(nextPost)) return jsonResponse({ error: "unsafe_html" }, 400, this.env);
      const updated = normalizeBoardPost(nextPost);
      if (!updated) return jsonResponse({ error: "invalid_post" }, 400, this.env);
      const changes = [];
      if (beforePost.title !== updated.title) changes.push("제목");
      if (beforePost.body !== updated.body) changes.push("내용");
      if (beforePost.category !== updated.category) changes.push("게시판");
      if (beforePost.htmlEnabled !== updated.htmlEnabled) changes.push("HTML");
      if (cleanBoardText(body?.newPostPassword, 200)) changes.push("비밀번호");
      if (!changes.length) changes.push("기타");
      posts[index] = updated;
      const savedPosts = await this.writePosts(posts);
      await this.cleanupUnreferencedMedia(getPostBoardMediaIds(beforePost), savedPosts);
      await this.tryAddAdminLog({
        action: "post_update",
        actor: access.claims?.role === "admin" || adminMode ? "admin" : (beforePost.authorMemberId === access.claims?.subject ? "member" : "post_password"),
        postId: updated.id,
        title: updated.title,
        beforeTitle: beforePost.title !== updated.title ? beforePost.title : "",
        changes,
        category: updated.category,
      });
      return boardJsonResponse(savedPosts, 200, this.env, { post: updated });
    }

    if (request.method === "DELETE" && postId) {
      const access = await this.getBoardAccessClaims(request);
      if (access.response) return access.response;
      const body = await parseJsonBody(request);
      const posts = await this.readPosts();
      const target = posts.find((post) => post.id === postId);
      if (!target) return jsonResponse({ error: "not_found" }, 404, this.env);
      if (!await canManagePostWithPasswordForClaims(target, body, access.claims, this.env)) {
        return jsonResponse({ error: "invalid_password" }, 401, this.env);
      }
      const adminMode = await isAdminPassword(body?.adminPassword || "", this.env);
      const nextPosts = posts.filter((post) => post.id !== postId);
      const savedPosts = await this.writePosts(nextPosts);
      await this.cleanupUnreferencedMedia(getPostBoardMediaIds(target), savedPosts);
      await this.tryAddAdminLog({
        action: "post_delete",
        actor: access.claims?.role === "admin" || adminMode ? "admin" : (target.authorMemberId === access.claims?.subject ? "member" : "post_password"),
        postId: target.id,
        title: target.title,
        category: target.category,
      });
      return boardJsonResponse(savedPosts, 200, this.env, { ok: true });
    }

    return jsonResponse({ error: "not_found" }, 404, this.env);
  }
}

async function runScheduledBackup(env, scheduledTime = Date.now()) {
  if (!env?.BOARD_STORE || !hasBackupR2(env)) {
    throw new Error("scheduled_backup_storage_not_configured");
  }
  const startedAt = Date.now();
  const id = env.BOARD_STORE.idFromName("free-board");
  const databaseResponse = await env.BOARD_STORE.get(id).fetch(new Request(
    "https://board-store/internal/backup",
    {
      method: "POST",
      headers: {
        "X-Internal-Backup": "scheduled-v1",
        "X-Backup-Time": String(Math.max(0, Math.floor(Number(scheduledTime) || Date.now()))),
      },
    }
  ));
  const databaseText = await databaseResponse.text();
  let databaseResult = {};
  try {
    databaseResult = JSON.parse(databaseText);
  } catch (_error) {
    databaseResult = { error: databaseText.slice(0, 300) || "invalid_backup_response" };
  }
  if (!databaseResponse.ok || databaseResult.ok !== true) {
    throw new Error(`database_backup_failed:${databaseResult.error || databaseResponse.status}`);
  }

  const mediaResult = await syncBoardMediaToBackup(env);
  const completedAt = Date.now();
  const status = {
    ok: true,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    scheduledTime: Math.max(0, Math.floor(Number(scheduledTime) || startedAt)),
    startedAt,
    completedAt,
    durationMs: completedAt - startedAt,
    database: databaseResult,
    media: mediaResult,
  };
  await env.BACKUP_BUCKET.put("status/latest.json", JSON.stringify(status), {
    httpMetadata: { contentType: "application/json; charset=utf-8" },
    customMetadata: {
      completedAt: new Date(completedAt).toISOString(),
      databaseKey: String(databaseResult.key || ""),
    },
  });
  console.log("scheduled_backup_complete", JSON.stringify({
    databaseKey: databaseResult.key,
    formatVersion: databaseResult.formatVersion || 1,
    encryptedBytes: databaseResult.encryptedBytes,
    uploadParts: databaseResult.uploadParts ?? null,
    mediaCopied: mediaResult.copied,
    durationMs: status.durationMs,
  }));
  return status;
}

function storeQuotaResponse(error, env) {
  const message = String(error?.message || "");
  if (!/duration|GB-s/i.test(message) || !/quota|daily|free tier|limit exceeded|exceeded.*limit/i.test(message)) return null;
  const retryAt = (Math.floor(Date.now() / 86400000) + 1) * 86400000;
  const response = jsonResponse({ error: "store_duration_limit", retryAt }, 503, env);
  response.headers.set("Retry-After", new Date(retryAt).toUTCString());
  return response;
}

const workerHandlers = {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return optionsResponse(request, env);

    const url = new URL(request.url);
    if (url.pathname === '/api/native-release' && request.method === 'POST') {
      try {
        const claims = await verifyGithubOidcToken(getBearerToken(request), env);
        if (!nativeReleasePublisherAllowed(claims, getExpectedGithubOidcRepository(env))) return jsonResponse({ error: 'native_release_publisher_denied' }, 403, env);
      } catch { return jsonResponse({ error: 'oidc_required' }, 401, env); }
      const bytes = await readBoundedRequestBody(request, NATIVE_RELEASE_LIMIT).catch(() => null);
      if (!bytes) return jsonResponse({ error: 'request_too_large' }, 413, env);
      return publishNativeRelease(env, request.headers, bytes);
    }
    if (/^\/api\/native-alerts\/(pair|device|status|history|receipt|update|apk|unlink)$/.test(url.pathname)) {
      if (request.headers.has('Origin') && !isAllowedOrigin(request, env)) return originNotAllowedResponse(env);
      if (!env.BOARD_STORE) return jsonResponse({ error: 'auth_storage_unavailable' }, 503, env);
      const headers = new Headers(request.headers); headers.set('X-Login-Client-IP', getClientIp(request));
      let body;
      if (!['GET', 'HEAD'].includes(request.method)) {
        try { body = await readBoundedRequestBody(request, API_BODY_MAX_BYTES); } catch { return jsonResponse({ error: 'invalid_request_body' }, 400, env); }
        if (!body) return jsonResponse({ error: 'request_too_large' }, 413, env);
      }
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName('free-board')).fetch(new Request(request.url, { method: request.method, headers, ...(body ? { body } : {}) }));
    }
    if (
      url.pathname === "/api/market-data"
      && ["GET", "POST"].includes(request.method)
      && request.headers.get("X-Market-Data-Sync") === "1"
    ) {
      const authResponse = await requireGithubOidc(request, env);
      if (authResponse) return authResponse;
      if (!env.BOARD_STORE) return jsonResponse({ error: "market_data_storage_not_configured" }, 500, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      const headers = new Headers(request.headers);
      headers.set("X-Market-Data-Sync", "1");
      const requestInit = {
        method: request.method,
        headers,
      };
      if (request.method === "POST") {
        requestInit.body = await request.arrayBuffer();
      }
      try {
        return await env.BOARD_STORE.get(id).fetch(new Request(request.url, requestInit));
      } catch (error) {
        const quota = storeQuotaResponse(error, env);
        if (quota) return quota;
        return jsonResponse({
          error: "market_data_forward_failed",
          message: String(error?.message || error || "unknown_error").slice(0, 300),
        }, 500, env);
      }
    }

    if (request.method === "GET" && url.pathname.startsWith("/api/board/media/")) {
      if (!isAllowedOrigin(request, env)) return originNotAllowedResponse(env);
      const authResponse = await requireBoardAccessStoredAuth(request, env);
      if (authResponse) return authResponse;
      return handleBoardMedia(request, env, url);
    }

    if (!isAllowedOrigin(request, env)) {
      return originNotAllowedResponse(env);
    }

    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("X-Login-Client-IP", getClientIp(request));
    if (!["GET", "HEAD"].includes(request.method)) {
      const isMediaBody = url.pathname === "/api/board/media" || parseBoardMediaUploadRoute(url)?.action === "chunk";
      let bytes;
      try {
        bytes = await readBoundedRequestBody(request, isMediaBody ? BOARD_MEDIA_R2_CHUNK_BYTES : API_BODY_MAX_BYTES);
      } catch (_error) {
        return jsonResponse({ error: "invalid_request_body" }, 400, env);
      }
      if (!bytes) return jsonResponse({ error: "request_too_large" }, 413, env);
      const contentType = String(requestHeaders.get("Content-Type") || "").toLowerCase();
      const isFormSession = url.pathname === "/api/session" && contentType.startsWith("application/x-www-form-urlencoded");
      const isPlainPassword = ["/api/admin/verify", "/api/usage/stats"].includes(url.pathname) && contentType.includes("text/plain");
      if (!isMediaBody && bytes.byteLength && !isFormSession && !isPlainPassword) {
        try {
          const body = JSON.parse(new TextDecoder().decode(bytes));
          if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid_json");
        } catch (_error) {
          return jsonResponse({ error: "invalid_json" }, 400, env);
        }
      }
      requestHeaders.delete("Content-Length");
      request = new Request(request, { headers: requestHeaders, body: bytes });
    } else {
      request = new Request(request, { headers: requestHeaders });
    }

    if (url.pathname === "/api/login/email/status" && request.method === "GET") {
      const emailDestinations = getEmailLoginDestinations(env);
      return jsonResponse({
        enabled: isEmailLoginConfigured(env),
        recipientCount: emailDestinations.length,
        expiresInSeconds: Math.floor(EMAIL_OTP_TTL_MS / 1000),
      }, 200, env);
    }
    if (url.pathname === "/api/signup/status" && request.method === "GET") {
      return jsonResponse({
        enabled: isMemberRegistrationEnabled(env),
        verificationRequired: false,
        passwordResetEnabled: isMemberEmailDeliveryConfigured(env),
      }, 200, env);
    }
    if (
      request.method === "POST"
      && (
        url.pathname === "/api/login/email/request"
        || url.pathname === "/api/login/email/verify"
        || url.pathname === "/api/login/member/password"
        || url.pathname === "/api/signup/request"
        || url.pathname === "/api/member/password/reset/request"
        || url.pathname === "/api/member/password/reset/confirm"
      )
    ) {
      if (!env.BOARD_STORE) {
        return jsonResponse({ error: "email_login_storage_not_configured" }, 503, env);
      }
      const id = env.BOARD_STORE.idFromName("free-board");
      const headers = new Headers(request.headers);
      headers.set("X-Login-Client-IP", getClientIp(request));
      return env.BOARD_STORE.get(id).fetch(new Request(request, { headers }));
    }
    if (url.pathname === "/api/login" && request.method === "POST") {
      if (env.BOARD_STORE) {
        const id = env.BOARD_STORE.idFromName("free-board");
        const headers = new Headers(request.headers);
        headers.set("X-Login-Client-IP", getClientIp(request));
        return env.BOARD_STORE.get(id).fetch(new Request(request, { headers }));
      }
      return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
    }
    if (url.pathname === "/api/logout" && request.method === "POST") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/session/extend" && request.method === "POST") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/session" && ["GET", "POST"].includes(request.method)) {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      if (request.method === "GET") return env.BOARD_STORE.get(id).fetch(request);
      const contentType = String(request.headers.get("Content-Type") || "").toLowerCase();
      if (!contentType.startsWith("application/x-www-form-urlencoded")) {
        return jsonResponse({ error: "invalid_session_refresh_request" }, 400, env);
      }
      const body = new URLSearchParams(await request.text());
      const token = String(body.get("token") || "").trim();
      if (token.length > 4096) {
        return jsonResponse({ error: "invalid_session_token" }, 400, env);
      }
      const headers = new Headers(request.headers);
      headers.delete("Content-Type");
      headers.delete("Content-Length");
      if (token) headers.set("Authorization", `Bearer ${token}`);
      return env.BOARD_STORE.get(id).fetch(new Request(request.url, {
        method: "GET",
        headers,
      }));
    }
    if (url.pathname === "/api/admin/verify" && request.method === "POST") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (request.method === 'POST' && /^\/api\/admin\/native-alerts\/(status|configure|pair|revoke|test)$/.test(url.pathname)) {
      if (!env.BOARD_STORE) return jsonResponse({ error: 'auth_storage_unavailable' }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName('free-board')).fetch(request);
    }
    if (url.pathname === "/api/usage/stats" && request.method === "POST") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "usage_storage_not_configured" }, 500, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      return env.BOARD_STORE.get(id).fetch(request);
    }
    if (url.pathname.startsWith("/api/admin/members") && request.method === "POST") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "member_storage_not_configured" }, 503, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      return env.BOARD_STORE.get(id).fetch(request);
    }
    if (request.method === "POST" && /^\/api\/admin\/chain-alerts\/(status|setup|connect|test|enabled|clear|upbit-key|upbit-clear)$/.test(url.pathname)) {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      const denied = await requireActiveStoredAuth(request, env);
      if (denied) return denied;
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (isProtectedContentPath(url)) {
      const authResponse = await requireActiveStoredAuth(request, env);
      if (authResponse) return authResponse;
    }
    if (isBoardAccessPath(url)) {
      const authResponse = await requireBoardAccessStoredAuth(request, env);
      if (authResponse) return authResponse;
    }
    if (url.pathname === "/api/screen-settings") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "screen_settings_storage_not_configured" }, 500, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      return env.BOARD_STORE.get(id).fetch(request);
    }
    if (url.pathname === "/api/audit-adjustments") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/coin-issues" || url.pathname.startsWith("/api/coin-issues/")) {
      if (!env.BOARD_STORE) return jsonResponse({ error: "coin_issues_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/market-data" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "market_data_storage_not_configured" }, 500, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      return env.BOARD_STORE.get(id).fetch(request);
    }
    if (url.pathname === "/api/coin-info" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "market_data_storage_not_configured" }, 500, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/admin/refresh-history") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/exchange-history" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "exchange_history_storage_not_configured" }, 500, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      return env.BOARD_STORE.get(id).fetch(request);
    }
    if (url.pathname === "/api/live-prices" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse(await fetchLivePricePayload(null), 200, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      return env.BOARD_STORE.get(id).fetch(request);
    }
    if (url.pathname === "/api/price-difference-fx" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/price-difference-quotes" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/coinbase-futures" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/kucoin-spot" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/bithumb-audit" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "auth_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/chain-monitor" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "monitor_storage_unavailable" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (["/api/l2-fees", "/api/l1-fees"].includes(url.pathname) && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "l2_fees_storage_not_configured" }, 503, env);
      return env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(request);
    }
    if (url.pathname === "/api/news" && request.method === "GET") {
      if (!env.BOARD_STORE) return jsonResponse(await fetchCoinnessNewsSafely(env), 200, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      return env.BOARD_STORE.get(id).fetch(request);
    }
    if (url.pathname === "/api/usage/beacon" || url.pathname === "/api/usage/stats" || url.pathname === "/api/board/logs") {
      if (!env.BOARD_STORE) return jsonResponse({ error: "usage_storage_not_configured" }, 500, env);
      const id = env.BOARD_STORE.idFromName("free-board");
      return env.BOARD_STORE.get(id).fetch(request);
    }
    if (url.pathname === "/api/board/categories") {
      return handleBoardCategories(request, env);
    }
    if (url.pathname === "/api/board/media" || url.pathname === "/api/board/media/uploads" || url.pathname.startsWith("/api/board/media/uploads/")) {
      return handleBoardMedia(request, env, url);
    }
    if (url.pathname === "/api/board/posts" || url.pathname.startsWith("/api/board/posts/")) {
      return handleBoardPosts(request, env, url);
    }

    return jsonResponse({ error: "not_found" }, 404, env);
  },

  async scheduled(event, env, ctx) {
    if (event?.cron === COIN_NEWS_CRON) {
      if (!env.BOARD_STORE) return;
      ctx.waitUntil(env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(new Request(
        "https://board-store/internal/coin-news-warm", { method: "POST" })));
      return;
    }
    if (event?.cron === COMPARISON_FX_WARM_CRON) {
      if (!env.BOARD_STORE) return;
      ctx.waitUntil(env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(new Request(
        "https://board-store/internal/exchange-alerts-warm", { method: "POST" })));
      ctx.waitUntil(env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(new Request(
        "https://board-store/internal/chain-monitor-warm", { method: "POST" })));
      ctx.waitUntil(env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(new Request(
        "https://board-store/internal/comparison-fx-warm", { method: "POST" })));
      ctx.waitUntil(env.BOARD_STORE.get(env.BOARD_STORE.idFromName("free-board")).fetch(new Request(
        "https://board-store/internal/telegram-catchup", { method: "POST" })));
      return;
    }
    ctx.waitUntil(runScheduledBackup(env, event?.scheduledTime || Date.now()));
  },
};

export default {
  scheduled: workerHandlers.scheduled,
  async fetch(request, env) {
    try {
      return await workerHandlers.fetch(request, env);
    } catch (error) {
      const quota = storeQuotaResponse(error, env);
      if (quota) return quota;
      throw error;
    }
  },
};
