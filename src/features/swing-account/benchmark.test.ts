import { describe, expect, it } from "vitest";

import type { SwingAccount } from "../../api/swingAccount";
import { compareWithSpy, maxDrawdown } from "./benchmark";

const account = {
  startDate: "2026-12-07", initialCash: 100,
  days: [{ date: "2026-12-07", equity: 110 }, { date: "2026-12-08", equity: 99 }, { date: "2026-12-09", equity: 105 }],
} as unknown as SwingAccount;

describe("account against SPY", () => {
  it("measures the largest fall from an earlier high", () => {
    expect(maxDrawdown([100, 110, 99, 105])).toBeCloseTo(-0.1);
    expect(maxDrawdown([1, 2, 3])).toBe(0);
  });

  it("compares from the close before the start to the last session both have", () => {
    const prices = [{ date: "2026-12-04", close: 200 }, { date: "2026-12-07", close: 190 }, { date: "2026-12-08", close: 210 }];
    const result = compareWithSpy(account, prices)!;
    expect(result.through).toBe("2026-12-08");
    expect(result.accountReturn).toBeCloseTo(-0.01);
    expect(result.spyReturn).toBeCloseTo(0.05);
    expect(result.spyDrawdown).toBeCloseTo(-0.05);
  });

  it("adds the idle-cash gain only when every session shown has one", () => {
    const prices = [{ date: "2026-12-04", close: 200 }, { date: "2026-12-07", close: 190 }, { date: "2026-12-08", close: 210 }];
    const days = [{ date: "2026-12-07", gain: -1 }, { date: "2026-12-08", gain: 2 }];
    const withCash = (value: typeof days) => compareWithSpy({ ...account, idleCash: { ticker: "BIL", fees: 1, days: value } }, prices)!.withBil;
    expect(withCash(days)!.change).toBeCloseTo(0.01);
    expect(withCash(days)!.fall).toBeCloseTo(101 / 109 - 1);
    expect(withCash(days.slice(0, 1))).toBeNull();
    expect(compareWithSpy(account, prices)!.withBil).toBeNull();
  });

  it("returns null without a close before the start or a common session", () => {
    expect(compareWithSpy(account, [{ date: "2026-12-07", close: 190 }])).toBeNull();
    expect(compareWithSpy(account, [{ date: "2026-12-04", close: 190 }])).toBeNull();
  });
});
