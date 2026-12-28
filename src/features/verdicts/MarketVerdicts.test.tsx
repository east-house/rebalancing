import { render } from "@testing-library/react";
import { expect, it } from "vitest";

import type { MarketReportBundle } from "../../api/marketReports";
import MarketVerdicts, { marketVerdicts } from "./MarketVerdicts";

const report = {
  marketDate: "2026-12-24", summary: { state: { state: "상승 추세" } },
  marketPhase: { marketDate: "2026-12-24", phase: "하락·완만", rawPhase: "보합", confirmSessions: 3 },
} as unknown as MarketReportBundle;

it("shows the reports' own verdicts unchanged, with the day's swing reading when it differs", () => {
  const rows = marketVerdicts(report, { state: "경계", ivvVs200: 0.004, marketDate: "2026-12-24" });
  expect(rows.map((row) => row.value)).toEqual(["상승 추세", "하락·완만", "경계"]);
  expect(rows[1].note).toBe("당일 판정은 보합");
});

it("says a verdict is missing instead of guessing", () => {
  const view = render(<MarketVerdicts report={report} longTerm={null} />);
  expect(view.getByText("자료 없음")).toBeTruthy();
});
