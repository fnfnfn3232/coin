import { createOidcTokenProvider } from "./oidc-token.mjs";

const token = createOidcTokenProvider({ audience: "coin-board-auth-market-data" });
const board = process.argv.includes("--listings") ? "upbit_listings" : process.argv.includes("--coverage") ? "chain_monitor" : process.argv.includes("--send-test") ? "notification_test" : "notification_health";
const response = await fetch("https://coin-board-auth.dlatl20000.workers.dev/api/market-data?probeComparison=" + board, {
  headers: { Authorization: `Bearer ${await token()}`, "X-Market-Data-Sync": "1" }, signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error("notification_check_http_" + response.status);
const result = await response.json();
if (board === "upbit_listings") {
  console.log(JSON.stringify(result));
  if (!result.generatedAt || !Array.isArray(result.latest) || !result.latest.length) throw new Error("upbit_listing_data_missing");
} else if (board === "chain_monitor") {
  if (result.monitorVersion !== 19) throw new Error("chain_diagnostics_not_current");
  console.log(JSON.stringify({ monitorVersion: result.monitorVersion, checkedAt: result.checkedAt, stale: result.stale, cycle: result.cycle,
    coverage: result.coverage, holdingsCoverage: result.holdingsCoverage, unavailable: result.unavailable, degradedSources: result.degradedSources,
    notifications: { pending: result.notifications?.pending, lastError: result.notifications?.lastError,
      exchangeSources: result.notifications?.exchangeSources, blockAlertExchanges: result.notifications?.blockAlertExchanges,
      basePollIntervalMs: result.notifications?.fastNotices?.baseIntervalMs,
      upbitKeyConfigured: result.notifications?.upbitKeyConfigured === true,
      upbitStreamState: result.notifications?.fastNotices?.upbit?.state,
      upbitStreamError: result.notifications?.fastNotices?.upbit?.error || "",
      upbitPollSource: result.notifications?.fastNotices?.upbitPoll?.source,
      upbitPollIntervalMs: result.notifications?.fastNotices?.upbitPoll?.intervalMs } }));
} else {
  if (!result.ok || result.notificationHealthVersion !== 1) throw new Error("notification_check_failed");
  console.log(JSON.stringify(result));
}
