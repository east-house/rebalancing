/**
 * C1 from C1_SPLIT_FROM on: once a stock is up PROFIT_TAKE_RETURN on its average cost, half of its
 * shares are sold at the next US close and the money goes to BIL. The stock then stays at half its
 * target weight until it leaves the target, so a gain is taken once per holding.
 */
import type { PortfolioReportPayload as Report } from "../../api/portfolioReport";
import { CASH_ETF, isCashEtf, isCore, type AccountDay, type Order, type PortfolioAccount } from "./portfolioReportModel";
import { PROFIT_TAKE_RETURN } from "./portfolioStrategies";

const HALF = 0.5;
export const PROFIT_REASON = `수익 확보: 산 값보다 ${PROFIT_TAKE_RETURN * 100}% 이상 올라 절반 매도`;

/** Stocks whose gain has reached the level and which were not halved yet. */
export function reachedProfit(holdings: AccountDay["holdings"], halved: string[] = []): string[] {
  return holdings.filter(item => !isCore(item.ticker) && !isCashEtf(item.ticker) && !halved.includes(item.ticker)
    && item.returnRate >= PROFIT_TAKE_RETURN).map(item => item.ticker).sort();
}

export const halfWeights = (names: Order["names"], halved: string[]): Order["names"] =>
  names.map(item => halved.includes(item.ticker) ? { ...item, weight: (item.weight ?? 0) * HALF } : item);

/** Between reviews: the current target with the given stocks at half weight and the rest in BIL. */
export function profitOrder(account: PortfolioAccount, report: Report, halve: string[], details: Order["selectionDetails"]): Order {
  const weights = account.targetWeights ?? {};
  const nameOf = (ticker: string) => account.holdings.find(item => item.ticker === ticker)?.name ?? report.quotes[ticker]?.name ?? ticker;
  const freed = halve.reduce((sum, ticker) => sum + (weights[ticker] ?? 0) * (1 - HALF), 0);
  const tickers = account.targetNames.includes(CASH_ETF) ? account.targetNames : [...account.targetNames, CASH_ETF];
  const names = halfWeights(tickers.map(ticker => ({ ticker, name: nameOf(ticker), weight: weights[ticker] ?? 0 })), halve)
    .map(item => isCashEtf(item.ticker) ? { ...item, weight: item.weight! + freed } : item);
  const weightOf = (ticker: string) => names.find(item => item.ticker === ticker)?.weight;
  return { reportDate: report.report_date_kst, signalDate: report.signal_market_date, executionDate: report.proposed_execution_date,
    names, feeRate: report.policy.transaction_cost_each_side ?? 0.001, reason: PROFIT_REASON, profitOnly: true, halve,
    selectionDetails: details?.map(item => ({ ...item, weight: weightOf(item.ticker) ?? item.weight,
      ...(halve.includes(item.ticker) ? { reason: `${item.reason} · 산 값보다 ${PROFIT_TAKE_RETURN * 100}% 이상 올라 절반만 보유` } : {}) })) };
}

/** Share counts a profit order aims for: half of each named stock, its net proceeds in BIL, the rest untouched. */
export function profitTargets(account: PortfolioAccount, order: Order, price: (ticker: string) => number): Map<string, number> {
  const halve = order.halve ?? [];
  const targets = new Map(account.holdings.map(item => [item.ticker, halve.includes(item.ticker) ? Math.floor(item.shares * HALF) : item.shares]));
  const proceeds = account.holdings.reduce((sum, item) => sum + (item.shares - targets.get(item.ticker)!) * price(item.ticker) * (1 - order.feeRate), 0);
  targets.set(CASH_ETF, (targets.get(CASH_ETF) ?? 0) + Math.floor(proceeds / (price(CASH_ETF) * (1 + order.feeRate))));
  return targets;
}
