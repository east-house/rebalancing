import { describe, expect, it } from "vitest";

import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { eventWord, issueCards } from "./issueRules";

const cluster = (topic: string, headline = `${topic} headline`): MarketReportRow => ({ topic, headline, url: "https://example.com/a", sources: "Reuters", interpretation: "확인할 것" });
const base = {
  displayDate: "2026-12-29", marketDate: "2026-12-28",
  indices: [{ ticker: "^GSPC", return_1d: -0.0016 }, { ticker: "^NDX", return_1d: -0.0028 }],
  risks: [{ ticker: "CL=F", close: 80.12, return_1d: -0.01 }, { ticker: "GC=F", close: 3607, return_1d: -0.0109 }, { ticker: "^VIX", close: 15.43, return_1d: 0.041 }],
  macro: [
    { series: "DGS10", value: 5.04, change: 0, observation_date: "2026-12-28" },
    { series: "DGS2", value: 4.85, change: 0, observation_date: "2026-12-28" },
    { series: "CPIAUCSL", value: 3.73, change: -0.35, observation_date: "2026-11-01" },
  ],
  themes: [{ theme: "AI 반도체", return_1d: 0.0072, relative_20d: 0.0102, leader: "Broadcom (AVGO)" }],
  sectors: [], news: [], newsClusters: [],
} as unknown as MarketReportBundle;
const report = (clusters: MarketReportRow[], extra: Partial<MarketReportBundle> = {}) => ({ ...base, newsClusters: clusters, ...extra }) as MarketReportBundle;

describe("issueCards", () => {
  it("puts war and trade news first and keeps the report's order for the rest", () => {
    const cards = issueCards(report([cluster("AI·반도체"), cluster("시장 일반"), cluster("연준·금리"), cluster("전쟁·분쟁")]));
    expect(cards.map((card) => card.topic)).toEqual(["전쟁·분쟁", "AI·반도체", "시장 일반"]);
  });

  it("treats general news led by a named event as event news", () => {
    const cards = issueCards(report([cluster("AI·반도체"), cluster("시장 일반", "Wall Street ends lower as Cuba attack dampens risk appetite")]));
    expect(cards[0]).toMatchObject({ topic: "시장 일반", word: "쿠바 공격 뉴스", figure: { value: "−0.2%" } });
    expect(cards[0].image).toMatch(/^\/issues\/conflict-/);
  });

  it("reads each figure from the report", () => {
    const [chip, fed, oil] = issueCards(report([cluster("AI·반도체"), cluster("연준·금리"), cluster("원유")]));
    expect(chip).toMatchObject({ word: "시장보다 강함", figure: { value: "+0.7%", tone: "up", label: "AI 반도체 테마 1일" } });
    expect(fed).toMatchObject({ word: "금리 제자리", figure: { value: "5.04%", tone: "flat", label: "미국 10년물 금리" } });
    expect(oil).toMatchObject({ word: "유가 하락", figure: { value: "−1.0%", tone: "down" } });
  });

  it("does not judge a rate from another day", () => {
    const macro = [{ series: "DGS10", value: 5.04, change: 0.1, observation_date: "2026-12-24" }];
    const [fed] = issueCards(report([cluster("연준·금리")], { macro }));
    expect(fed.word).toBe("연준·금리 뉴스");
    expect(fed.figure).toMatchObject({ label: "미국 10년물 금리 (2026.12.24)", tone: "flat" });
  });

  it("still shows a card when its figure is missing or its topic is new", () => {
    const [oil, unknown] = issueCards(report([cluster("원유"), cluster("새 주제")], { risks: [], indices: [] }));
    expect(oil.figure).toBeNull();
    expect(unknown.image).toMatch(/^\/issues\/general-/);
  });

  it("groups the articles by topic when a report has no clusters", () => {
    const news = [{ topic: "원유", title: "Oil falls - Reuters", source: "Reuters", url: "https://example.com/1" }, { topic: "원유", title: "Oil again", source: "CNBC", url: "https://example.com/2" }];
    const cards = issueCards(report([], { news }));
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ topic: "원유", headline: "Oil falls" });
    expect(cards[0].articles).toHaveLength(2);
  });

  it("lists the topic's articles, or the lead article alone", () => {
    const news = [{ topic: "원유", title: "Oil falls - Reuters", source: "Reuters", url: "https://example.com/1" }, { topic: "고용", title: "x", source: "y", url: "javascript:alert(1)" }];
    const [oil, jobs, chip] = issueCards(report([cluster("원유"), cluster("고용"), cluster("AI·반도체")], { news }));
    expect(oil.articles).toEqual([{ title: "Oil falls", source: "Reuters", url: "https://example.com/1" }]);
    expect(jobs.articles[0].url).toBe("");
    expect(chip.articles).toHaveLength(1);
  });
});

describe("eventWord", () => {
  it.each([
    ["Wall Street ends lower as Cuba attack dampens risk appetite", "쿠바 공격 뉴스"],
    ["Stocks rise on Ukraine ceasefire", "우크라이나 휴전 뉴스"],
    // Two places: the headline alone cannot say which one the attack is about.
    ["Stocks Settle Lower on US-China Tensions and US Strike on Cuba", ""],
    ["Stocks slip on geopolitical worries", ""],
    ["Cuban coffee exports rise", ""],
    ["World stocks under pressure after US strike on Cuba", "쿠바 공격 뉴스"],
    ["China tariffs weigh on chipmakers", "중국 관세 뉴스"],
    // Event words used in another sense.
    ["China trade war fears hit chipmakers", "중국 무역 갈등 뉴스"],
    ["Price war in China hits EV makers", ""],
    ["Nvidia strikes deal with China", ""],
    ["Canada rail workers strike on Monday", ""],
    ["Cyber attack on Mexico bank", ""],
  ])("%s → %s", (headline, word) => expect(eventWord(headline)).toBe(word));
});
