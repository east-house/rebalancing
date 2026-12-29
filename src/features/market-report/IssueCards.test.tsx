import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import type { MarketReportBundle } from "../../api/marketReports";
import IssueCards from "./IssueCards";

const report = {
  displayDate: "2026-12-29", marketDate: "2026-12-28", macro: [], themes: [], sectors: [], risks: [],
  indices: [{ ticker: "^GSPC", return_1d: -0.0016 }],
  newsClusters: [{ topic: "전쟁·분쟁", headline: "Wall Street ends lower as Cuba attack dampens risk appetite - Reuters", sources: "Reuters", url: "https://example.com/1" }],
  news: [1, 2].map((n) => ({ topic: "전쟁·분쟁", title: `Article ${n} - Reuters`, source: "Reuters", url: `https://example.com/${n}` })),
} as unknown as MarketReportBundle;

// jsdom has no modal dialogs.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; this.dispatchEvent(new Event("close")); };
});
afterEach(cleanup);

describe("IssueCards", () => {
  it("shows the event and the figure on the picture and opens every article", () => {
    render(<IssueCards report={report} />);
    const card = screen.getByRole("button", { name: /쿠바 공격 뉴스/ });
    expect(card.textContent).toContain("−0.2%");
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(card);
    const dialog = screen.getByRole("dialog", { name: "전쟁·분쟁 · 쿠바 공격 뉴스" });
    expect(within(dialog).getAllByRole("link")).toHaveLength(2);

    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so when no news was collected", () => {
    render(<IssueCards report={{ ...report, news: [], newsClusters: [] }} />);
    expect(screen.getByText(/수집된 관련 뉴스가 없습니다/)).toBeTruthy();
  });
});
