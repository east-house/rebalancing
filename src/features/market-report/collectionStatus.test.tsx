import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { MarketReportBundle } from "../../api/marketReports";
import { earningsFailed, eventsFailed } from "./collectionStatus";
import { EmptyEarnings, EmptyEvents } from "./EmptySchedule";

const report = (quality: Record<string, unknown>) => ({ quality, earnings: [] }) as unknown as MarketReportBundle;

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
});
