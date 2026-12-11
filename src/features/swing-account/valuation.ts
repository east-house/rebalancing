import type { SwingAccount, SwingPosition, SwingTrade } from "../../api/swingAccount";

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

export interface OpenLot { date: string; at: string; price: number; shares: number }

/** The lot of ``ticker`` still held when session ``date`` opened: its buy (date, time, price) and the
 * shares left after earlier sells. Null when nothing was held. Session dates are compared as given. */
export function openLotBefore(trades: SwingTrade[], ticker: string, date: string): OpenLot | null {
  return trades.filter((item) => item.ticker === ticker && item.date < date)
    .sort((a, b) => a.at.localeCompare(b.at))
    .reduce<OpenLot | null>((lot, trade) => {
      if (trade.side === "BUY") return { date: trade.date, at: trade.at, price: trade.price, shares: (lot?.shares ?? 0) + trade.shares };
      if (!lot) return null;
      return lot.shares - trade.shares > 0 ? { ...lot, shares: lot.shares - trade.shares } : null;
    }, null);
}
