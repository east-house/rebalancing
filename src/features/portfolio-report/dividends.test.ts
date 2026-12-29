import { describe, expect, it } from "vitest";
import { chain, fixture } from "./accountTestData";
import { advanceAccount, createAccount, type DividendTable } from "./portfolioReportModel";

/** Bought on 2026-08-31 and held on 09-01. */
const held = () => advanceAccount(createAccount("2026-08-31", 10000), chain());
const nextReport = () => fixture("2026-09-03", "2026-09-02");
const laterReport = () => fixture("2026-09-04", "2026-09-03");
const paid = (exDate: string, amount = 1): DividendTable => ({ A: [{ exDate, amount }] });

describe("C1 배당", () => {
  it("credits shares held before the ex-date once, as cash and total profit", () => {
    const before = held();
    const shares = before.holdings.find((item) => item.ticker === "A")!.shares;
    const plain = advanceAccount(before, [nextReport()]);
    const after = advanceAccount(before, [nextReport()], {}, paid("2026-09-02"));
    expect(shares).toBeGreaterThan(0);
    expect(after.cash - plain.cash).toBeCloseTo(shares);
    expect(after.days.at(-1)!.equity - plain.days.at(-1)!.equity).toBeCloseTo(shares);
    expect(after.days.at(-1)!.dividends).toMatchObject([{ id: "A:2026-09-02", shares, cash: shares, reportDate: "2026-09-03" }]);

    const again = advanceAccount(after, [laterReport()], {}, paid("2026-09-02"));
    expect(again.dividends).toHaveLength(1);
    expect(again.days.at(-1)!.dividends).toBeUndefined();
    expect(again.days.at(-1)!.dividendTotal).toBeCloseTo(shares);
  });

  it("catches up a dividend an earlier report missed, without rewriting that report", () => {
    const missed = advanceAccount(held(), [nextReport()]);
    const caught = advanceAccount(missed, [laterReport()], {}, paid("2026-09-02"));
    expect(caught.days.slice(0, -1)).toEqual(missed.days);
    expect(caught.days.at(-1)!.dividends).toHaveLength(1);
    expect(caught.days.at(-1)!.explanation!.join(" ")).toContain("지난 배당");
  });

  it("does not credit future ex-dates, shares bought on the ex-date, or tickers never held", () => {
    const before = held();
    expect(advanceAccount(before, [nextReport()], {}, paid("2026-09-03")).dividends).toBeUndefined();
    // Bought at the 2026-08-31 close: a buyer on the ex-date does not receive it.
    expect(advanceAccount(before, [nextReport()], {}, paid("2026-08-31")).dividends).toBeUndefined();
    expect(advanceAccount(before, [nextReport()], {}, { NONE: [{ exDate: "2026-09-02", amount: 1 }] }).dividends).toBeUndefined();
  });
});
