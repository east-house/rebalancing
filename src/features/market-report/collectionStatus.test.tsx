import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { MarketReportBundle } from "../../api/marketReports";
import { earningsEstimated, earningsFailed, eventsFailed } from "./collectionStatus";
import { EmptyEarnings, EmptyEvents, EstimatedEarningsNote } from "./EmptySchedule";

const report = (quality: Record<string, unknown>) => ({ quality, marketDate: "2026-12-28", earnings: [] }) as unknown as MarketReportBundle;

describe("schedule collection status", () => {
  it("tells a failed collection from an empty schedule", () => {
    const failed = report({ calendars: { bea: { error: "no table", rows: 0 }, bls: { error: "403", fallback_used: true } }, earnings: { ok: false } });
    const empty = report({ calendars: { bea: { error: null }, bls: { error: "403", fallback_used: true } }, earnings: { ok: true } });
    expect([eventsFailed(failed), earningsFailed(failed)]).toEqual([true, true]);
    expect([eventsFailed(empty), earningsFailed(empty)]).toEqual([false, false]);
    expect(eventsFailed(report({}))).toBe(false);
  });

  it("links to the official calendars only after a failure", () => {
    const failed = render(<><EmptyEvents report={report({ calendars: { bls: { error: "403" } } })} /><EmptyEarnings report={report({ earnings: { ok: false } })} /></>);
    expect(failed.container.textContent).toContain("일정을 가져오지 못했습니다");
    expect(failed.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "https://www.bls.gov/schedule/", "https://www.bea.gov/news/schedule", "https://www.nasdaq.com/market-activity/earnings"]);
    failed.unmount();
    const empty = render(<EmptyEvents report={report({})} />);
    expect(empty.queryByRole("link")).toBeNull();
  });

  it("says that dates are estimated only when they are", () => {
    const estimated = report({ earnings: { ok: true, estimated: true } });
    expect([earningsEstimated(estimated), earningsEstimated(report({ earnings: { ok: true } })), earningsEstimated(report({}))]).toEqual([true, false, false]);
    const listed = { ...estimated, marketDate: "2027-01-08", earnings: [{ report_date: "2027-01-12", symbol: "JPM", estimated: true }] } as unknown as MarketReportBundle;
    const note = render(<EstimatedEarningsNote report={listed} />);
    expect(note.container.textContent).toContain("예상한 날짜");
    note.unmount();
    const none = render(<><EstimatedEarningsNote report={estimated} /><EmptyEarnings report={estimated} /></>);
    expect(none.container.textContent).toMatch(/^확정 일정을 받지 못했습니다.*예상하면.*없습니다/);
    none.unmount();
    expect(render(<EstimatedEarningsNote report={report({ earnings: { ok: true } })} />).container.textContent).toBe("");
  });
});
