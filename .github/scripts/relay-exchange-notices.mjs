import { buildBinanceNoticeRelay, normalizeBinanceNoticeRelay } from "../../server-auth/exchange-notices.js";
import { createOidcTokenProvider } from "./oidc-token.mjs";

const relay = await buildBinanceNoticeRelay();
const clean = normalizeBinanceNoticeRelay(relay);
const token = createOidcTokenProvider({ audience: "coin-board-auth-market-data" });
for (let attempt = 0; attempt < 3; attempt++) {
  const response = await fetch("https://coin-board-auth.dlatl20000.workers.dev/api/market-data?exchangeNotices=1", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(45000), headers: { Authorization: `Bearer ${await token()}`,
      "X-Market-Data-Sync": "1", "Content-Type": "application/json" }, body: JSON.stringify(clean),
  });
  if (response.ok) {
    const result = await response.json();
    if (result.ok !== true || !Array.isArray(result.accepted) || result.accepted.length !== Object.keys(clean.sources).length) throw new Error("notice_relay_not_acknowledged");
    console.log(JSON.stringify({ accepted: result.accepted, errors: relay.errors }));
    if (Object.keys(relay.errors).length) process.exitCode = 1;
    break;
  }
  await response.body?.cancel();
  if (attempt === 2) throw new Error(`notice_relay_http_${response.status}`);
  await new Promise(resolve => setTimeout(resolve, 5000));
}
