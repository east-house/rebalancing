import { describe, expect, it } from "vitest";

import { groupByTopic, issueTopics, sectorNews, type NewsDigest, type NewsItem } from "./newsDigest";

const item = (date: string, topic: string, headline: string): NewsItem => ({
  date, marketDate: date, topic, headline, url: `https://example.com/${headline}`, sources: "", tone: "", interpretation: "",
  confirmation: "주가 반영", priceNote: "", itemCount: 1,
});

describe("뉴스 묶음", () => {
  it("gives theme news to the sectors holding a third of the theme, and oil and finance news to their sector", () => {
    const topics = groupByTopic([
      item("2026-12-04", "원전·전력망", "Grid"), item("2026-12-03", "AI·반도체", "Chips"),
      item("2026-12-04", "원유", "Oil"), item("2026-12-04", "금융·보험", "Banks"), item("2026-12-04", "고용", "Jobs"),
    ]);

    const bySector = sectorNews(topics);

    expect(bySector.get("Information Technology")?.map((news) => news.headline)).toEqual(["Chips"]);
    expect(bySector.get("Utilities")?.map((news) => news.headline)).toEqual(["Grid"]); // CEG·VST·NRG of 8
    expect(bySector.get("Industrials")?.map((news) => news.headline)).toEqual(["Grid"]); // BWXT·GEV·ETN·PWR
    expect(bySector.get("Energy")?.map((news) => news.headline)).toEqual(["Oil"]); // CCJ alone is under a third
    expect(bySector.get("Financials")?.map((news) => news.headline)).toEqual(["Banks"]);
    expect([...bySector.values()].flat().some((news) => news.headline === "Jobs")).toBe(false);
  });

  it("keeps market-wide issue news up to the report on screen", () => {
    const digest = { schemaVersion: 1, builtAt: "", reports: [], items: [item("2026-12-04", "고용", "Jobs"), item("2026-12-02", "연준·금리", "Fed"), item("2026-12-04", "AI·반도체", "Chips")] } as NewsDigest;

    expect(issueTopics(digest, "2026-12-04").map((topic) => topic.topic).sort()).toEqual(["고용", "연준·금리"]);
    expect(issueTopics(digest, "2026-12-03").map((topic) => topic.topic)).toEqual(["연준·금리"]);
    expect(issueTopics(null, "2026-12-04")).toEqual([]);
  });
});
