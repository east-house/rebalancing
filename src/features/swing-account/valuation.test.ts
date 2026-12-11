import { describe, expect, it } from "vitest";

import type { SwingAccount, SwingPosition } from "../../api/swingAccount";
import { openLotBefore, unrealized, valuation } from "./valuation";

const position = (ticker: string, shares: number, entryPrice: number, lastPrice?: number, lastPriceAt?: string): SwingPosition => ({
  ticker, name: ticker, setup: "돌파", entryDate: "2026-12-07", entryAt: "2026-12-07T14:30:00Z", entryPrice, shares, initialShares: shares,
  cost: shares * entryPrice * 1.001, stop: 1, stopBasis: "", atr: 1, target1: 2, target2: 3, mddTarget: null, firstHit: false,
  highestClose: null, sessionsHeld: 0, ...(lastPrice != null ? { lastPrice, lastPriceAt } : {}),
});
const base: SwingAccount = { startDate: "2026-12-07", initialCash: 10000, cash: 0, feeRate: 0.001, positions: [], trades: [], days: [], sessions: ["2026-12-07"] };

describe("스윙 계좌 평가", () => {
  it("counts held stocks before the first close instead of cash alone", () => {
    // Two $5,000 buys with 0.1% fees: only the fees are lost.
    const account = { ...base, cash: 10000 - 2 * 5005, positions: [position("AAA", 50, 100), position("BBB", 25, 200)] };
    const result = valuation(account);
    expect(result.equity).toBeCloseTo(9990);
    expect(result.returnRate).toBeCloseTo(-0.001);
    expect(result.asOf).toBeNull();
  });

  it("uses each position's latest price and the newest observation time", () => {
    const account = { ...base, cash: 1000, positions: [position("AAA", 10, 100, 110, "2026-12-07T15:35:00Z"), position("BBB", 5, 200, 190, "2026-12-07T15:30:00Z")] };
    const result = valuation(account);
    expect(result.stocks).toBe(10 * 110 + 5 * 190);
    expect(result.equity).toBe(1000 + 2050);
    expect(result.asOf).toBe("2026-12-07T15:35:00Z");
    expect(unrealized(account.positions[0])).toBeCloseTo(1100 - 1001);
  });

  it("is cash alone with no positions, dated by the last close", () => {
    const account = { ...base, cash: 10100, days: [{ date: "2026-12-07", equity: 10100, cash: 10100, returnRate: 0.01, positions: 0, buys: 1, sells: 1, realizedPnl: 100 }] };
    expect(valuation(account)).toMatchObject({ equity: 10100, returnRate: expect.closeTo(0.01), asOf: "2026-12-07" });
  });
});

describe("이전 거래일에 산 물량", () => {
  const trade = (id: string, date: string, side: "BUY" | "SELL", shares: number, price = 100) =>
    ({ id, date, at: `${date}T15:00:00Z`, ticker: "AAA", side, shares, price, fee: 0, realizedPnl: 0, reason: "" });
  it("returns the buy still held at the session's open, after partial sells", () => {
    const trades = [trade("1", "2026-12-04", "BUY", 20, 102), trade("2", "2026-12-07", "SELL", 10), trade("3", "2026-12-08", "SELL", 10)];
    expect(openLotBefore(trades, "AAA", "2026-12-04")).toBeNull();
    expect(openLotBefore(trades, "AAA", "2026-12-07")).toMatchObject({ date: "2026-12-04", price: 102, shares: 20 });
    expect(openLotBefore(trades, "AAA", "2026-12-08")).toMatchObject({ shares: 10 });
    expect(openLotBefore(trades, "AAA", "2026-12-09")).toBeNull();
    expect(openLotBefore(trades, "BBB", "2026-12-09")).toBeNull();
  });
});
