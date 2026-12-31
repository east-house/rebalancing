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
    const card = screen.getByRole("button", { name: /쿠바 공격 속 S&P 500 하락/ });
    expect(card.textContent).toContain("−0.2%");
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(card);
    const dialog = screen.getByRole("dialog", { name: "쿠바 공격 속 S&P 500 하락" });
    expect(within(dialog).getAllByRole("link")).toHaveLength(2);

    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says what happened and why, and names the source and its licence when opened", () => {
    const issueBriefs = [{
      topic: "전쟁·분쟁", headline: "미국, 쿠바 아바나항 공격", what: "미국이 아바나항을 공격했다.", why: "드론 시설이 있다고 주장했다.", next: "쿠바가 외교 관계를 끊었다.",
      sources: [{ title: "2026 United States attack on Cuba", publisher: "Wikipedia", url: "https://example.com/wiki", license: "CC BY-SA 4.0" }],
    }];
    render(<IssueCards report={{ ...report, issueBriefs }} />);
    const card = screen.getByRole("button", { name: /미국, 쿠바 아바나항 공격/ });
    expect(card.textContent).toContain("왜드론 시설이 있다고 주장했다.");
    expect(card.textContent).not.toContain("외교 관계");

    fireEvent.click(card);
    const dialog = screen.getByRole("dialog", { name: "미국, 쿠바 아바나항 공격" });
    expect(dialog.textContent).toContain("쿠바가 외교 관계를 끊었다.");
    expect(within(dialog).getByRole("link", { name: "CC BY-SA 4.0" }).getAttribute("href")).toContain("creativecommons.org");
  });

  it("says so when no news was collected", () => {
    render(<IssueCards report={{ ...report, news: [], newsClusters: [] }} />);
    expect(screen.getByText(/수집된 관련 뉴스가 없습니다/)).toBeTruthy();
  });
});
