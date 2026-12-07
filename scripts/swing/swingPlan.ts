/**
 * Writes the trading report's priority swing candidates for one market-report bundle as JSON, so
 * the swing mock account (market_report_pipeline/swing_account.py) buys exactly the candidates the
 * trading page marks, with the same stop and take-profit levels. No dates are read or converted.
 *
 *   vite-node scripts/swing/swingPlan.ts -- <bundle.json> <out.json>
 */
import { readFileSync, writeFileSync } from "node:fs";

import type { MarketReportBundle } from "../../src/api/marketReports";
import { swingPlan } from "../../src/features/swing-account/swingPlan";

const [input, output] = process.argv.slice(2).filter((arg) => arg !== "--");
if (!input || !output) {
  console.error("usage: vite-node scripts/swing/swingPlan.ts -- <bundle.json> <out.json>");
  process.exit(2);
}
const bundle = JSON.parse(readFileSync(input, "utf8")) as MarketReportBundle;
writeFileSync(output, JSON.stringify(swingPlan(bundle), null, 2));
