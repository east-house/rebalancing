/**
 * Monthly reports of the C1 account. A month is the month of the Korean report date, because C1
 * reviews its target at the first Korean weekday report of each month. Nothing here moves or
 * converts a date: report dates are grouped by their written "YYYY-MM" prefix.
 */
import type { AccountDay, PortfolioAccount, Trade } from "./portfolioReportModel";

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface MonthSummary {
  month: string;
  firstDay: AccountDay;
  lastDay: AccountDay;
  /** The day this month's review placed an order, if it did. */
  review: AccountDay | null;
  /** Equity at the end of the previous month, or the initial capital in the first month. */
  startEquity: number;
  endEquity: number;
  pnl: number;
  returnRate: number;
  trades: Trade[];
  realizedPnl: number;
}

export const monthOf = (reportDate: string): string => reportDate.slice(0, 7);

/** "2026-11" → "2026년 11월" */
export function monthLabel(month: string): string {
  const [year, value] = month.split("-");
  return `${year}년 ${Number(value)}월`;
}

/** One summary per Korean report month the account has, oldest first. */
export function monthlySummaries(account: PortfolioAccount): MonthSummary[] {
  const groups = new Map<string, AccountDay[]>();
  for (const day of account.days) {
    const key = monthOf(day.reportDate);
    groups.set(key, [...(groups.get(key) ?? []), day]);
  }
  let startEquity = account.initialCapital;
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, days]) => {
    const firstDay = days[0], lastDay = days[days.length - 1];
    const trades = days.flatMap((day) => day.trades);
    const summary: MonthSummary = {
      month, firstDay, lastDay,
      review: days.find((day) => day.pending?.reportDate === day.reportDate) ?? null,
      startEquity, endEquity: lastDay.equity,
      pnl: lastDay.equity - startEquity,
      returnRate: startEquity > 0 ? lastDay.equity / startEquity - 1 : 0,
      trades,
      realizedPnl: trades.filter((trade) => trade.side === "SELL").reduce((sum, trade) => sum + trade.realizedPnl, 0),
    };
    startEquity = lastDay.equity;
    return summary;
  });
}
