import { describe, expect, it } from "vitest";

import type { SwingAccount, SwingPosition, SwingTrade } from "../../api/swingAccount";
import { closedLotPnls, followBuys, followHoldings, holdingOrders, planIsAhead, sizeBoost } from "./followPlan";
import type { SwingPlan, SwingPlanItem } from "./swingPlan";

const position = (overrides: Partial<SwingPosition> = {}): SwingPosition => ({
  ticker: "XLU", name: "Utilities", setup: "경고일 방어", entryDate: "2026-12-22", entryAt: "2026-12-22T14:30:00Z", entryPrice: 43,
  shares: 23, initialShares: 23, cost: 990, stop: 41.5, stopBasis: "ATR", atr: 0.7, target1: 44.2, target2: 45.5, mddTarget: null,
  firstHit: false, highestClose: 43.2, sessionsHeld: 2, lastPrice: 43.3, ...overrides,
});
const account = (overrides: Partial<SwingAccount> = {}): SwingAccount => ({
  startDate: "2026-12-07", initialCash: 10000, cash: 6500, feeRate: 0.001, positions: [position()], trades: [], days: [],
  sessions: ["2026-12-23"], ...overrides,
});
const item = (ticker: string, overrides: Partial<SwingPlanItem> = {}): SwingPlanItem => ({
  ticker, name: ticker, kind: "ETF", setup: "눌림", reference: 100, stop: 95, stopBasis: "ATR", atr: 2, target1: 104, target2: 108, mddTarget: null, ...overrides,
});
const plan = (overrides: Partial<SwingPlan> = {}): SwingPlan => ({
  displayDate: "2026-12-24", marketDate: "2026-12-23", tradeDate: "2026-12-24", sizeMultiplier: 0.5, phase: "하락·완만",
  candidates: [item("AAA"), item("XLU"), item("BBB", { setup: "돌파" }), item("CCC", { reference: 1500 })], ...overrides,
});
const trade = (ticker: string, side: "BUY" | "SELL", realizedPnl = 0, shares = 10): SwingTrade => ({
  id: `${ticker}-${side}-${realizedPnl}`, date: "2026-12-08", at: "2026-12-08T15:00:00Z", ticker, side, shares, price: 10, fee: 0, realizedPnl, reason: "",
});

describe("따라 하기 계산", () => {
  it("sizes each buy at capital ÷ 5 × the day's size and skips what the account would not buy", () => {
    const buys = followBuys(plan(), account(), 5000, "하락 추세");
    expect(buys.amount).toBe(500);
    expect(buys.items.map((row) => [row.ticker, row.shares, row.skip])).toEqual([
      ["AAA", 4, null], // 500 / (100 × 1.001)
      ["XLU", 0, "계좌가 이미 보유 중이라 새로 사지 않음"],
      ["BBB", 0, "하락 추세 날의 돌파 셋업이라 사지 않음"],
      ["CCC", 0, "배정 금액으로 1주 미만"],
    ]);
  });

  it("treats a missing or out-of-range size as ×1, like the account", () => {
    expect(followBuys(plan({ sizeMultiplier: null }), account(), 10000, null).amount).toBe(2000);
    expect(followBuys(plan({ sizeMultiplier: 3 }), account(), 10000, null).amount).toBe(2000);
  });

  it("applies the account's ×1.5 boost once the last 20 closed positions reach a profit factor of 1.2", () => {
    const wins = Array.from({ length: 20 }, (_, index) => [trade(`W${index}`, "BUY"), trade(`W${index}`, "SELL", index < 12 ? 10 : -10)]).flat();
    expect(closedLotPnls(wins)).toHaveLength(20);
    expect(sizeBoost(wins)).toBe(1.5);
    expect(sizeBoost(wins.slice(0, 38))).toBe(1);
    expect(followBuys(plan(), account({ trades: wins }), 10000, null).amount).toBe(1500);
  });

  it("counts a position closed only after its last share is sold", () => {
    expect(closedLotPnls([trade("A", "BUY"), trade("A", "SELL", 5, 5)])).toEqual([]);
    expect(closedLotPnls([trade("A", "BUY"), trade("A", "SELL", 5, 5), trade("A", "SELL", -2, 5)])).toEqual([3]);
  });

  it("scales the holdings and says which ones a new follower should buy", () => {
    const rows = followHoldings(account({ positions: [position(), position({ ticker: "IBB", firstHit: true, shares: 1 }), position({ ticker: "XLY", lastPrice: 44.5 })] }), 20000, "하락·완만");
    expect(rows.map((row) => [row.ticker, row.shares, row.join, row.reason])).toEqual([
      ["XLU", 46, true, "지금 따라 사도 됨"],
      ["IBB", 2, false, "1차 익절 뒤 남은 절반이라 새로 사지 않음"],
      ["XLY", 46, false, "1차 익절가에 닿아 사지 않음"],
    ]);
    expect(followHoldings(account(), 300, null)[0].reason).toBe("비율로 줄이면 1주 미만");
  });

  it("lists the next session's orders from the account's exit rules", () => {
    expect(holdingOrders(position(), "하락·완만")).toEqual(["손절 주문 41.50", "1차 익절가 44.20에 절반 지정가 매도"]);
    expect(holdingOrders(position({ sessionsHeld: 9 }), null)).toContain("이번 거래일에 1차 익절가에 못 닿으면 종가에 전량 매도 (10거래일)");
    const after = position({ firstHit: true, highestClose: 45, mddTarget: 45.2 });
    expect(holdingOrders(after, "보합")).toEqual([
      "손절 주문 41.50",
      "종가가 42.90 이하이면 종가에 매도 (최고 종가 −3 ATR, 최고 종가가 오르면 함께 오름)",
      "45.20에 나머지 지정가 매도 (MDD 익절)",
    ]);
    expect(holdingOrders(after, "추세 상승")).toEqual([
      "손절 주문 41.50",
      "종가가 42.20 이하이면 종가에 매도 (최고 종가 −4 ATR, 최고 종가가 오르면 함께 오름)",
    ]);
    expect(holdingOrders(position({ firstHit: true, sessionsHeld: 19 }), null).at(-1)).toBe("이번 거래일 종가에 전량 매도 (최대 보유 20거래일)");
  });

  it("knows whether the plan's session is still ahead of the account", () => {
    expect(planIsAhead(plan(), account())).toBe(true);
    expect(planIsAhead(plan({ tradeDate: "2026-12-23" }), account())).toBe(false);
    expect(planIsAhead(plan({ tradeDate: null }), account())).toBe(false);
  });
});
