import { describe, expect, it } from "vitest";

import configText from "../../../config/market-report.yaml?raw";
import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { linkedThemes, linkVerdict, THEME_MEMBER_SECTORS, themeLinks, themeSectorKeys, themeSectorLabel } from "./themeLinks";

// 2026-11-30 ranks: staples, discretionary and real estate on top; health care 5th, IT last.
const SECTOR_ORDER = ["Consumer Staples", "Consumer Discretionary", "Real Estate", "Communication Services", "Health Care", "Utilities", "Financials", "Materials", "Industrials", "Energy", "Information Technology"];
const KOREAN: Record<string, string> = { "Health Care": "헬스케어", Industrials: "산업재", "Information Technology": "정보기술", "Real Estate": "부동산", Utilities: "유틸리티" };
const SECTORS: MarketReportRow[] = SECTOR_ORDER.map((sector, index) => ({ sector, sector_display: `${KOREAN[sector] ?? sector} (${sector})`, rank: index + 1 }));

function report(themes: string[], leaders: MarketReportRow[] = [], sectors = SECTORS): MarketReportBundle {
  return { sectors, themes: themes.map((theme, index) => ({ theme, rank: index + 1 })), leaders } as unknown as MarketReportBundle;
}

const REGN_SECTOR = { scope: "sector", group: "Health Care", ticker: "REGN", company_ticker: "Regeneron Pharmaceuticals (REGN)" };
const REGN_THEME = { scope: "theme", group: "바이오테크", ticker: "REGN", company_ticker: "Regeneron Pharmaceuticals (REGN)" };
const NO_DEFENSE_LEADER = { scope: "theme", group: "방산", company_ticker: "강세 종목 없음" };

/** `themes:` block of config/market-report.yaml → theme → member tickers. */
function configThemes(): Record<string, string[]> {
  const block = configText.split(/^themes:\s*$/m)[1].split(/^\S/m)[0];
  const result: Record<string, string[]> = {};
  for (const match of block.matchAll(/^\s+"([^"]+)":\s*\r?\n\s+proxy:.*\r?\n\s+members:\s*\[([^\]]*)\]/gm)) {
    result[match[1]] = match[2].split(",").map((ticker) => ticker.trim()).filter(Boolean);
  }
  return result;
}

describe("섹터·테마 연결", () => {
  it("keeps the member list in sync with the pipeline config", () => {
    const config = configThemes();
    expect(Object.keys(config).length).toBeGreaterThan(0);
    expect(Object.fromEntries(Object.entries(THEME_MEMBER_SECTORS).map(([theme, members]) => [theme, Object.keys(members).sort()])))
      .toEqual(Object.fromEntries(Object.entries(config).map(([theme, members]) => [theme, [...members].sort()])));
  });

  it("finds the sectors that hold at least a third of a theme's members", () => {
    expect(themeSectorKeys("방산")).toEqual(["Industrials"]);
    expect(themeSectorKeys("원전·전력망")).toEqual(["Industrials", "Utilities"]);
    expect(themeSectorKeys("데이터센터")).toEqual(["Real Estate", "Information Technology"]);
    expect(themeSectorKeys("없는 테마")).toEqual([]);
    expect(themeSectorLabel(report([]), "방산")).toBe("산업재 9위");
  });

  it("judges each top theme by the rank of its sectors and flags a leader shared with a sector", () => {
    const links = themeLinks(report(["바이오테크", "방산", "데이터센터", "AI 반도체"], [REGN_SECTOR, REGN_THEME, NO_DEFENSE_LEADER]));
    expect(links.map((link) => [link.theme, link.strength])).toEqual([
      ["바이오테크", "섹터 중위권"],
      ["방산", "섹터 하위권"],
      ["데이터센터", "섹터도 상위권"],
    ]);
    expect(links[0]).toMatchObject({ leader: "Regeneron Pharmaceuticals (REGN)", sharedWith: "헬스케어" });
    expect(links[1]).toMatchObject({ leader: null, sharedWith: null });
  });

  it("states one conclusion that keeps middle and bottom sectors apart", () => {
    const mixed = themeLinks(report(["바이오테크", "방산", "데이터센터"]));
    expect(linkVerdict(mixed)).toEqual({
      lead: "테마 강세, 일부 업종에서만 확인",
      points: ["데이터센터: 관련 섹터도 상위 3위 안입니다.", "바이오테크: 관련 섹터가 중위권입니다.", "방산: 관련 섹터가 하위권이라 소수 종목 중심의 움직임입니다."],
    });
    // 2026-11-30: no top theme's sector is in the top three, and 사이버보안 trails the S&P 500.
    const nov30 = themeLinks({ ...report(["바이오테크", "방산", "사이버보안"]), themes: [
      { theme: "바이오테크", rank: 1, relative_20d: 0.063 }, { theme: "방산", rank: 2, relative_20d: 0.04 }, { theme: "사이버보안", rank: 3, relative_20d: -0.015 },
    ] } as unknown as MarketReportBundle);
    expect(linkVerdict(nov30)).toEqual({
      lead: "테마 강세, 업종 전반으로는 확산 안 됨",
      points: ["바이오테크: 관련 섹터가 중위권입니다.", "방산·사이버보안: 관련 섹터가 하위권이라 소수 종목 중심의 움직임입니다.", "사이버보안: 순위는 높지만 20일 수익률이 S&P 500보다 낮습니다."],
    });
    expect(linkVerdict(themeLinks(report(["데이터센터"])))?.lead).toBe("테마와 업종 흐름이 같은 방향");
    expect(linkVerdict(themeLinks(report(["바이오테크"], [], [])))).toBeNull();
  });

  it("lists the themes a sector leader belongs to before same-sector top themes", () => {
    const bundle = report(["바이오테크", "방산", "로봇·자동화", "데이터센터"]);
    expect(linkedThemes(bundle, "Health Care", "ISRG")).toEqual(["로봇·자동화 3위 구성 종목", "바이오테크 1위와 같은 섹터"]);
    expect(linkedThemes(bundle, "Consumer Staples", "COST")).toEqual([]);
  });
});
