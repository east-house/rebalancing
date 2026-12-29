import { describe, expect, it } from "vitest";
import { chain, fixture } from "./accountTestData";
import { advanceAccount, dividendsAsOf, createAccount, type DividendTable } from "./portfolioReportModel";

/** Bought on 2026-08-31 and held on 09-01. */
const held = () => advanceAccount(createAccount("2026-08-31", 10000), chain());
const nextReport = () => fixture("2026-09-03", "2026-09-02");
const laterReport = () => fixture("2026-09-04", "2026-09-03");
const paid = (exDate: string, amount = 1): DividendTable => ({ A: { dividends: [{ exDate, amount }] } });

describe("C1 배당", () => {
  it("credits shares held before the ex-date once, as cash and total profit", () => {
    const before = held();
    const shares = before.holdings.find((item) => item.ticker === "A")!.shares;
    const plain = advanceAccount(before, [nextReport()]);
    const after = advanceAccount(before, [nextReport()], {}, paid("2026-09-02"));
    expect(shares).toBeGreaterThan(0);
    expect(after.cash - plain.cash).toBeCloseTo(shares * 0.85);
    expect(after.days.at(-1)!.equity - plain.days.at(-1)!.equity).toBeCloseTo(shares * 0.85);
    expect(after.days.at(-1)!.dividends).toMatchObject([{ id: "A:2026-09-02", shares, cash: shares * 0.85, tax: shares * 0.15, reportDate: "2026-09-03" }]);

    const again = advanceAccount(after, [laterReport()], {}, paid("2026-09-02"));
    expect(again.dividends).toHaveLength(1);
    expect(again.days.at(-1)!.dividends).toBeUndefined();
    expect(again.days.at(-1)!.dividendTotal).toBeCloseTo(shares * 0.85);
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
    expect(advanceAccount(before, [nextReport()], {}, { NONE: { dividends: [{ exDate: "2026-09-02", amount: 1 }] } }).dividends).toBeUndefined();
  });

  it("does not credit dividends the purchase price already had taken out, however many", () => {
    const before = held();
    const purchase = before.days.flatMap((day) => day.trades).find((trade) => trade.ticker === "A" && trade.side === "BUY")!;
    const credited = (gap: number): string[] => (advanceAccount(before, [nextReport(), laterReport()], {}, {
      A: { dividends: [{ exDate: "2026-09-02", amount: 0.3 }, { exDate: "2026-09-03", amount: 0.32 }], closes: { [purchase.executionDate]: purchase.price + gap } },
    }).dividends ?? []).map((item) => item.exDate);
    expect(credited(0)).toEqual(["2026-09-02", "2026-09-03"]);
    expect(credited(0.3)).toEqual(["2026-09-03"]);
    expect(credited(0.61)).toEqual([]);
    const unknown = advanceAccount(before, [nextReport()], {}, { A: { dividends: [{ exDate: "2026-09-02", amount: 0.3 }], closes: {} } });
    expect(unknown.dividends).toBeUndefined(); // no traded close to compare with: decided by a later report
    expect(credited(purchase.price)).toHaveLength(2); // a later split changes the provider's past closes
  });

  it("withholds the tax of a dividend credited before tax once, on the next report, leaving published days as they were", () => {
    const taxed = advanceAccount(held(), [nextReport()], {}, paid("2026-09-02"));
    const { tax, ...credit } = taxed.dividends![0];
    const gross = credit.cash + tax!;
    const beforeTax = { ...taxed, cash: taxed.cash + tax!, dividends: [{ ...credit, cash: gross }] };

    const after = advanceAccount(beforeTax, [laterReport()], {}, paid("2026-09-02"));
    const plain = advanceAccount(taxed, [laterReport()], {}, paid("2026-09-02"));
    expect(after.cash).toBeCloseTo(plain.cash);
    expect(after.days.slice(0, -1)).toEqual(beforeTax.days);
    expect(after.days.at(-1)!.dividendTotal).toBeCloseTo(gross * 0.85);
    expect(after.days.at(-1)!.explanation!.join(" ")).toContain("원천징수");
    // The earlier report keeps showing what it credited; the later one shows the tax.
    expect(dividendsAsOf(after, credit.reportDate)).toEqual([{ ...credit, cash: gross }]);
    expect(dividendsAsOf(after, after.days.at(-1)!.reportDate)[0].tax).toBeCloseTo(gross * 0.15);
  });
});
