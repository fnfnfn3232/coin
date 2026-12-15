import { createOidcTokenProvider } from "./oidc-token.mjs";

const token = createOidcTokenProvider({ audience: "coin-board-auth-market-data" });
const board = process.argv.includes("--send-test") ? "notification_test" : "notification_health";
const response = await fetch("https://coin-board-auth.dlatl20000.workers.dev/api/market-data?probeComparison=" + board, {
  headers: { Authorization: `Bearer ${await token()}`, "X-Market-Data-Sync": "1" }, signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error("notification_check_http_" + response.status);
const result = await response.json();
if (!result.ok || result.notificationHealthVersion !== 1) throw new Error("notification_check_failed");
console.log(JSON.stringify(result));
