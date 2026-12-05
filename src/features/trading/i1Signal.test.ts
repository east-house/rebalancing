import { describe, expect, it } from "vitest";

import { fixture } from "../portfolio-report/accountTestData";
import { i1Marks, i1Signal, i1Term, previousReportDate } from "./i1Signal";

describe("I1 신호 요약", () => {
  it("lists the target holdings with dates as the I1 report states them", () => {
    const signal = i1Signal(fixture("2026-12-04", "2026-12-03", "2026-12-04"));

    expect(signal).toMatchObject({ reportDate: "2026-12-04", signalDate: "2026-12-03", executionDate: "2026-12-04", hasPrevious: false, added: [], removed: [] });
    expect(signal.holdings.map((item) => item.ticker)).toEqual(["IVV", "A", "B", "C", "D"]);
    expect(signal.holdings[0].rank).toBeNull(); // the core ETF has no rank
    expect(signal.candidates).toEqual([{ ticker: "Z", name: "Company Z", rank: 6, score: 0.5 }]);
  });

  it("names what entered and left since the previous I1 report", () => {
    const previous = fixture("2026-12-03", "2026-12-02");
    const current = { ...fixture("2026-12-04", "2026-12-03"), selection: fixture().selection.map((item) => (item.ticker === "D" ? { ...item, ticker: "Z", name: "Company Z" } : item)) };

    const signal = i1Signal(current, previous);

    expect(signal).toMatchObject({ hasPrevious: true, added: ["Z"], removed: ["D"] });
    expect(signal.candidates.map((item) => item.ticker)).toEqual(["D"]); // held names are not repeated as candidates
  });

  it("marks holdings and candidates within the hold rank", () => {
    const payload = { ...fixture(), policy: { ...fixture().policy, hold_rank: 6 } };

    const marks = i1Marks(payload);

    expect(marks.get("A")).toBe("I1 보유");
    expect(marks.get("Z")).toBe("I1 후보 6위");
    expect(i1Marks({ ...payload, policy: { ...payload.policy, hold_rank: 5 } }).has("Z")).toBe(false);
    expect(i1Marks(null).size).toBe(0);
  });

  it("finds the report before a date in the index", () => {
    const reports = [{ reportDate: "2026-12-04" }, { reportDate: "2026-12-02" }, { reportDate: "2026-12-03" }];

    expect(previousReportDate(reports, "2026-12-04")).toBe("2026-12-03");
    expect(previousReportDate(reports, "2026-12-02")).toBeNull();
  });
});

it("shows the I1 pipeline's English policy codes in Korean", () => {
  expect(i1Term("first KST weekday report of each month")).toBe("매월 첫 평일 리포트");
  expect(i1Term("상승 우위")).toBe("상승 우위");
});
