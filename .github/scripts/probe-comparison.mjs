import identity from "../../comparison-identity.js";
import { createOidcTokenProvider } from "./oidc-token.mjs";

const token = createOidcTokenProvider({ audience: "coin-board-auth-market-data" });
let failed = 0;
for (const board of ["chain_monitor", "notification_health", "fx", "upbit", "bithumb", "binance", "coinbase", "gateio", "bybit", "bitget", "okx", "coinbase_futures", "bithumb_audit", "audit", "bootstrap", "delivery", "telegram"]) {
  try {
    let result;
    const versionAttempts = ["delivery", "telegram", "chain_monitor"].includes(board) ? 25 : 13;
    for (let attempt = 0; attempt < versionAttempts; attempt += 1) {
      let response;
      for (let transportAttempt = 0; transportAttempt < 3; transportAttempt += 1) {
        try {
          response = await fetch(`https://coin-board-auth.dlatl20000.workers.dev/api/market-data?probeComparison=${board}`, {
            headers: { Authorization: `Bearer ${await token()}`, "X-Market-Data-Sync": "1" }, signal: AbortSignal.timeout(45000),
          });
          if (board === "chain_monitor" && response.status >= 500 && transportAttempt < 2) {
            await response.body?.cancel();
            await new Promise(resolve => setTimeout(resolve, 2000 * (transportAttempt + 1)));
            continue;
          }
          if (response.status === 401) {
            await response.body?.cancel();
            response = await fetch(`https://coin-board-auth.dlatl20000.workers.dev/api/market-data?probeComparison=${board}`, {
              headers: { Authorization: `Bearer ${await token(true)}`, "X-Market-Data-Sync": "1" }, signal: AbortSignal.timeout(45000),
            });
          }
          break;
        } catch (error) {
          if (transportAttempt === 2) throw error;
          await new Promise(resolve => setTimeout(resolve, 1000 * (transportAttempt + 1)));
        }
      }
      if (!response.ok) throw new Error(`probe_http_${response.status}`);
      result = await response.json();
      if (result.implementation === 7
        && (board !== "chain_monitor" || result.monitorVersion === 19 && result.referenceRows === 0 && result.probeVersion === 5 && result.alertFormatVersion === 8 && result.rowCount > 0
          && result.cycle?.budgetMs === 45000 && Number.isInteger(result.cycle.deferred)
          && Array.isArray(result.coverage?.singleSource) && Number.isInteger(result.coverage.redundantResponding)
          && result.coverage?.configured > 100 && result.coverage.responding + result.coverage.backupMonitoring > 100
          && Array.isArray(result.unavailable) && typeof result.notifications?.configured === "boolean" && result.notifications.minimumHaltMinutes === 10
          && result.notifications.confirmations === 2 && result.notifications.recoveryNotifications === false && result.notifications.exchangeNoticeVersion === 6
          && result.notifications.blockAlertExchanges?.join(",") === "upbit,bithumb"
          && result.notifications.blockAlertValueLimitsKrw?.upbit === 2200000000 && result.notifications.blockAlertValueLimitsKrw?.bithumb === 1500000000
          && result.notifications.fastNotices?.version === 3 && result.notifications.fastNotices.baseIntervalMs === 2500
          && result.notifications.fastNotices.upbitPoll?.intervalMs >= 2500
          && result.holdingsCoverage?.targets > 0 && Number.isInteger(result.holdingsCoverage.modifiedQuantities))
        && (board !== "bithumb_audit" || result.auditVersion === 1)
        && (board !== "delivery" || (result.securityVersion === 1 && result.deliveryVersion === 1 && result.coinContentVersion === 3 && result.coinRetentionVersion === 2 && result.coinContentIndexVersion === 1))
        && (board !== "telegram" || result.telegramVersion === 9 && result.channels?.some(channel => channel.channel === "shrimp_notice"))) {
        if (board === "telegram" && (!result.ok || !result.matchingRepair?.complete) && attempt < versionAttempts - 1) {
          await new Promise(resolve => setTimeout(resolve, 10000));
          continue;
        }
        break;
      }
      // Active Durable Objects may defer code updates for five minutes.
      if (attempt === versionAttempts - 1) throw new Error("new_worker_not_propagated:" + JSON.stringify({
        implementation: result.implementation, securityVersion: result.securityVersion, deliveryVersion: result.deliveryVersion, coinContentVersion: result.coinContentVersion,
        coinRetentionVersion: result.coinRetentionVersion, coinContentIndexVersion: result.coinContentIndexVersion, exchange: result.exchange, error: result.error,
        ...(board === "chain_monitor" ? { monitorVersion: result.monitorVersion, coverage: result.coverage,
          exchangeNoticeVersion: result.notifications?.exchangeNoticeVersion, exchangeSources: result.notifications?.exchangeSources } : {}),
      }));
      await new Promise(resolve => setTimeout(resolve, ["delivery", "telegram", "chain_monitor"].includes(board) ? 15000 : 5000));
    }
    if (board === "audit") {
      const rows = result.local.map(item => {
        const listed = result.references.flatMap(source => source.rows.filter(candidate => identity.symbol(candidate, source.board) === identity.symbol(item.row, item.board))
          .map(candidate => ({ ...candidate, board: source.board })));
        const matches = listed.filter(candidate => identity.matches(item.row, candidate, { baseBoard: item.board, referenceBoard: candidate.board, info: item.info }));
        const domestic = matches.length ? [] : result.local.filter(candidate => candidate.board !== item.board
          && identity.matches(item.row, candidate.row, { baseBoard: item.board, referenceBoard: candidate.board, info: item.info, referenceInfo: candidate.info }));
        return { board: item.board, symbol: item.row.symbol, name: item.row.englishName, capVerified: item.row.marketIdentityVerified,
          matches: matches.map(row => `${row.board}:${row.symbol}`),
          domestic: domestic.length === 1 ? domestic.map(item => `${item.board}:${item.row.symbol}`) : [],
          ...(!matches.length && listed.length ? { candidates: listed.map(row => ({ board: row.board, symbol: row.symbol, name: row.englishName })) } : {}) };
      });
      console.log(JSON.stringify({ exchange: "audit", total: rows.length, matched: rows.filter(row => row.matches.length).length,
        domesticFallback: rows.filter(row => row.domestic.length),
        unverified: rows.filter(row => row.candidates), unavailable: rows.filter(row => !row.matches.length && !row.candidates),
        reported: rows.filter(row => ["SOON", "BEAM", "FLUID", "PIEVERSE", "CC", "WAVES", "B3", "UP2", "UP", "ICNT"].includes(row.symbol)) }));
    } else console.log(JSON.stringify(result));
    if (result.error || result.identityError || (board === "fx" ? !result.rate || result.stale : board === "telegram" ? !result.ok
      || !result.matchingRepair?.complete || result.matchingRepair.bodyUnavailable > 0
      || result.matchingAudit?.missing?.length > 0 || result.matchingAudit?.unexpected?.length > 0
      : board === "notification_health" ? !result.ok
      : board === "chain_monitor" ? result.stale || result.cycle?.deferred > 0 || result.cycle?.gapMs > 90000 || result.notifications?.enabled && (Object.keys(result.notifications.exchangeSources || {}).length !== 1
        || !result.notifications.exchangeSources?.upbit?.checkedAt || result.notifications.exchangeSources?.upbit?.error
        || result.notifications.fastNotices?.bithumb?.state !== "disabled")
      : !["audit", "bootstrap", "delivery"].includes(board) && !result.quoteCount)) failed += 1;
  } catch (error) { console.log(JSON.stringify({ exchange: board, error: error.message })); failed += 1; }
}
if (failed) console.log(`::warning title=Production quote source issues::${failed} sources require investigation; inspect the sanitized diagnostics above.`);
