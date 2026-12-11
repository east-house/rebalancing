/**
 * Swing plans for many market-report bundles in one process, for the backtest
 * (market_report_pipeline/swing_backtest.py). Same functions as scripts/swing/swingPlan.ts, so the
 * backtest trades exactly the candidates and levels the trading page and the account use.
 * No dates are read or converted: each entry carries the bundle's own tradeDate.
 *
 *   vite-node scripts/swing/swingPlanBatch.ts -- <bundle folder> <out.json>
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { MarketReportBundle } from "../../src/api/marketReports";
import { swingPlan, swingResearch } from "../../src/features/swing-account/swingPlan";

const [folder, output] = process.argv.slice(2).filter((arg) => arg !== "--");
if (!folder || !output) {
  console.error("usage: vite-node scripts/swing/swingPlanBatch.ts -- <bundle folder> <out.json>");
  process.exit(2);
}
const plans = readdirSync(folder)
  .filter((name) => name.endsWith(".json"))
  .sort()
  .map((name) => JSON.parse(readFileSync(join(folder, name), "utf8")) as MarketReportBundle)
  .filter((bundle) => bundle.tradeDate)
  .map((bundle) => ({ ...swingPlan(bundle), research: swingResearch(bundle) }));
writeFileSync(output, JSON.stringify(plans));
