import { describe, expect, it } from "vitest";

import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { buildNewsDigest, cleanHeadline, groupByTopic, newsForTheme, parseConfirmation } from "./newsDigest";

function report(displayDate: string, marketDate: string, newsClusters: MarketReportRow[]): MarketReportBundle {
  return {
    schemaVersion: 2, displayDate, marketDate, generatedAt: "", purpose: "",
    summary: { state: {}, topSector: null, weakestSector: null, topTheme: null },
    indices: [], risks: [], sectors: [], themes: [], leaders: [], macro: [], todayEvents: [], upcomingEvents: [], news: [], quality: {},
    newsClusters,
  };
}

const cluster = (topic: string, headline: string, price: string, url = "https://example.com/a"): MarketReportRow => ({
  topic, headline, url, sources: "MarketWatch", tone: "혼합·중립", interpretation: "확인 포인트", price_confirmation: price, item_count: 2,
});

describe("news digest", () => {
  it("reads the price-check label and keeps the measured part", () => {
    expect(parseConfirmation("부분 확인: AI 반도체 1일 +1.0%, 20일 상대 -2.0%")).toEqual({ confirmation: "일부 반영", priceNote: "AI 반도체 1일 +1.0%, 20일 상대 -2.0%" });
    expect(parseConfirmation("시장 반응: S&P 500 -2.0%, Nasdaq 100 -2.2%").confirmation).toBe("지수 반응");
    expect(parseConfirmation("미반영: AI 반도체 1일 -2.6%").confirmation).toBe("미반영");
    expect(parseConfirmation("가격 반응 확인 불가")).toEqual({ confirmation: "확인 불가", priceNote: "" });
  });

  it("drops a trailing source name only when it is the listed source", () => {
    expect(cleanHeadline("Citi warns a key signal - MarketWatch", "MarketWatch")).toBe("Citi warns a key signal");
    expect(cleanHeadline("S&P 500 - a pause", "Reuters")).toBe("S&P 500 - a pause");
  });

  it("covers the latest reports only, keeps their dates and rejects non-web links", () => {
    const reports = [
      report("2026-11-20", "2026-11-19", [cluster("AI·반도체", "Chips slide - MarketWatch", "미확인: AI 반도체 1일 -2.6%")]),
      report("2026-11-19", "2026-11-18", [cluster("원유", "Oil rises", "시장 반응: S&P 500 +0.1%", "javascript:alert(1)")]),
      report("2026-11-18", "2026-11-17", [cluster("AI·반도체", "Old", "확인: AI 반도체 1일 +1%")]),
    ];
    const digest = buildNewsDigest(reports, "2026-11-30T00:00:00.000Z", 2);
    expect(digest.reports).toEqual([{ displayDate: "2026-11-20", marketDate: "2026-11-19" }, { displayDate: "2026-11-19", marketDate: "2026-11-18" }]);
    expect(digest.items.map((i) => [i.date, i.marketDate, i.headline, i.confirmation])).toEqual([
      ["2026-11-20", "2026-11-19", "Chips slide", "미반영"], ["2026-11-19", "2026-11-18", "Oil rises", "지수 반응"]]);
    expect(digest.items[1].url).toBe("");
  });

  it("groups by topic, most news first, with a tally of price checks and the linked theme", () => {
    const digest = buildNewsDigest([
      report("2026-11-20", "2026-11-19", [cluster("AI·반도체", "A", "미확인: x"), cluster("원유", "B", "시장 반응: y")]),
      report("2026-11-19", "2026-11-18", [cluster("AI·반도체", "C", "확인: z")]),
    ], "2026-11-30T00:00:00.000Z");
    const [first, second] = groupByTopic(digest.items);
    expect(first.topic).toBe("AI 반도체"); // shown under the report's theme name
    expect(first.kind).toBe("theme");
    expect(first.theme).toBe("AI 반도체");
    expect(second.topic).toBe("원유");
    expect(second.kind).toBe("issue");
    expect(first.items.map((i) => i.headline)).toEqual(["A", "C"]);
    expect(first.counts).toMatchObject({ "주가 반영": 1, "미반영": 1 });
    expect(second.theme).toBeUndefined();
    expect(newsForTheme(digest, "AI 반도체").map((i) => i.headline)).toEqual(["A", "C"]);
  });
});
