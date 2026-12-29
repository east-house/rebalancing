/** The swing account next to the S&P 500 ETF (SPY) over the same sessions, on closing prices. */
import type { ClosePoint } from "../../api/marketData";
import { parseMarketHistoryPayload } from "../../api/marketHistory";
import type { SwingAccount } from "../../api/swingAccount";

/** SPY's daily closes for the last year (dividends not included). */
export async function loadSpyCloses(): Promise<ClosePoint[]> {
  const response = await fetch("/api/market-data/history/US/SPY", { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`SPY 종가 조회 실패 (${response.status})`);
  return parseMarketHistoryPayload(await response.json()).prices;
}

/** Largest fall from an earlier high, as a negative ratio (0 when it never fell). */
export function maxDrawdown(values: readonly number[]): number {
  return values.reduce((state, value) => {
    const peak = Math.max(state.peak, value);
    return { peak, worst: Math.min(state.worst, value / peak - 1) };
  }, { peak: -Infinity, worst: 0 }).worst;
}

export interface AccountComparison {
  /** Last session both the account and SPY have a close for. */
  through: string;
  accountReturn: number; accountDrawdown: number;
  spyReturn: number; spyDrawdown: number;
  /** The account with its idle cash held in BIL; null until BIL is known for every session shown. */
  withBil: { change: number; fall: number } | null;
}

/** The account's equity plus what its idle cash would have made in BIL, over the same sessions. */
function withIdleCash(account: SwingAccount, through: string): AccountComparison["withBil"] {
  const gains = new Map(account.idleCash?.days.map((day) => [day.date, day.gain]));
  const days = account.days.filter((day) => day.date <= through);
  if (!days.every((day) => gains.has(day.date))) return null;
  const equity = [account.initialCash, ...days.map((day) => day.equity + gains.get(day.date)!)];
  return { change: equity.at(-1)! / account.initialCash - 1, fall: maxDrawdown(equity) };
}

/** From the close before the account's first session to the last common close; null without the prices. */
export function compareWithSpy(account: SwingAccount, prices: readonly ClosePoint[]): AccountComparison | null {
  const base = [...prices].reverse().find((point) => point.date < account.startDate);
  const dates = new Set(prices.map((point) => point.date));
  const through = [...account.days].reverse().find((day) => dates.has(day.date))?.date;
  if (!base || !through) return null;
  const equity = [account.initialCash, ...account.days.filter((day) => day.date <= through).map((day) => day.equity)];
  const spy = [base.close, ...prices.filter((point) => point.date >= account.startDate && point.date <= through).map((point) => point.close)];
  return {
    through,
    accountReturn: equity.at(-1)! / account.initialCash - 1, accountDrawdown: maxDrawdown(equity),
    spyReturn: spy.at(-1)! / base.close - 1, spyDrawdown: maxDrawdown(spy),
    withBil: withIdleCash(account, through),
  };
}
