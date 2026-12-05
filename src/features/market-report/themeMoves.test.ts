import { describe, expect, it } from "vitest";

import type { MarketReportBundle } from "../../api/marketReports";
import { themeMoves } from "./themeMoves";

function report(themes: MarketReportBundle["themes"]): MarketReportBundle {
  return { themes } as MarketReportBundle;
}

describe("themeMoves", () => {
  it("lists only themes with a notable move, with their related article", () => {
    const moves = themeMoves(report([
      { theme: "사이버보안", move_window: "5일", move_return: 0.083, move_relative: 0.0555, move_cause: "관련 뉴스 있음",
        move_news_count: 2, move_headline: "Why Is CrowdStrike Stock Surging Today?", move_url: "https://example.test/crwd" },
      { theme: "방산", move_window: null },
      { theme: "AI 반도체", move_window: "1일", move_return: -0.025, move_relative: -0.0247, move_cause: "원인 미확인",
        move_news_count: 0, move_headline: null, move_url: null },
    ]));

    expect(moves.map((move) => move.theme)).toEqual(["사이버보안", "AI 반도체"]);
    expect(moves[0]).toMatchObject({ explained: true, newsCount: 2, summary: "사이버보안 5일 +8.3% · S&P 500 대비 +5.5%p" });
    expect(moves[1]).toMatchObject({ explained: false, summary: "AI 반도체 1일 −2.5% · S&P 500 대비 −2.5%p" });
  });

  it("does not render a non-http link", () => {
    const [move] = themeMoves(report([
      { theme: "사이버보안", move_window: "1일", move_cause: "관련 뉴스 있음", move_headline: "x", move_url: "javascript:alert(1)" },
    ]));

    expect(move.explained).toBe(false);
  });

  it("is empty for reports built before the move columns", () => {
    expect(themeMoves(report([{ theme: "사이버보안", rank: 1 }]))).toEqual([]);
  });
});
