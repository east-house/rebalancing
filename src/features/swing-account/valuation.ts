import type { SwingAccount, SwingPosition } from "../../api/swingAccount";

/** A position's latest known price; before any recorded price, its entry price. */
export const markPrice = (position: SwingPosition) => position.lastPrice ?? position.entryPrice;

/** Unrealized P&L against the remaining cost (buy fees included in the cost). */
export const unrealized = (position: SwingPosition) => position.shares * markPrice(position) - position.cost;

export interface Valuation {
  equity: number; stocks: number; unrealized: number; returnRate: number;
  /** When the prices used were observed (ISO), or the last closed session's date when no position is held. */
  asOf: string | null;
}

/** Account value now: cash plus every held position at its latest known price. */
export function valuation(account: SwingAccount): Valuation {
  const stocks = account.positions.reduce((sum, position) => sum + position.shares * markPrice(position), 0);
  const equity = account.cash + stocks;
  const stamps = account.positions.flatMap((position) => (position.lastPriceAt ? [position.lastPriceAt] : [])).sort();
  return {
    equity, stocks,
    unrealized: account.positions.reduce((sum, position) => sum + unrealized(position), 0),
    returnRate: equity / account.initialCash - 1,
    asOf: stamps.at(-1) ?? account.days.at(-1)?.date ?? null,
  };
}
