import { describe, expect, it } from "vitest";

import { isSitePath, parseRoute, pathOf, routeMeta, sectionOf, slugify } from "./routes";

describe("site routes", () => {
  it.each([
    ["/", { page: "home" }],
    ["/market/", { page: "market" }],
    ["/market/2026-11-20", { page: "market", date: "2026-11-20" }],
    ["/news", { page: "stocks" }], // news merged into 테마 및 섹터
    ["/trading/2026-12-04", { page: "trading", date: "2026-12-04" }],
    ["/watchlist", { page: "stocks" }],
    ["/market/news", { page: "stocks" }],
    ["/stocks/nvda", { page: "stock", ticker: "NVDA" }],
    ["/sectors/utilities", { page: "sector", slug: "utilities" }],
    ["/themes/ai-%EB%B0%98%EB%8F%84%EC%B2%B4", { page: "theme", slug: "ai-반도체" }],
    ["/tools/vr", { page: "vr" }],
    ["/tools/dividend", { page: "calculator", kind: "dividend" }],
    ["/guide/glossary", { page: "glossary" }],
    ["/terms", { page: "info", kind: "terms" }],
    ["/etf-research", { page: "home" }],
  ])("parses %s", (path, route) => {
    expect(parseRoute(path)).toEqual(route);
  });

  it("round-trips paths and assigns sections", () => {
    for (const path of ["/", "/market", "/market/2026-11-20", "/trading", "/trading/2026-12-04", "/calendar", "/stocks", "/stocks/AMD", "/tools", "/vr", "/portfolio-report", "/tools/dca", "/guide", "/guide/glossary", "/guide/vr-method", "/about"]) {
      expect(pathOf(parseRoute(path))).toBe(path);
    }
    expect(sectionOf(parseRoute("/portfolio-report"))).toBe("portfolio");
    expect(sectionOf(parseRoute("/calendar"))).toBe("market");
    expect(sectionOf(parseRoute("/stocks"))).toBe("themes");
    expect(sectionOf(parseRoute("/sectors/utilities"))).toBe("themes");
    expect(sectionOf(parseRoute("/trading"))).toBe("trading");
    // C1 monthly reports by Korean report month.
    expect(parseRoute("/portfolio-report/2026-11")).toEqual({ page: "portfolio", month: "2026-11" });
    expect(pathOf({ page: "portfolio", month: "2026-11" })).toBe("/portfolio-report/2026-11");
    expect(parseRoute("/portfolio-report/2026-13")).toEqual({ page: "home" });
    // The removed reader-holdings page address opens the portfolio report.
    expect(parseRoute("/portfolio-report/mine")).toEqual({ page: "portfolio" });
    expect(sectionOf(parseRoute("/privacy"))).toBeUndefined();
  });

  it("opens the trading report for the swing account's old addresses", () => {
    // The swing account is part of the trading report since 2026-12-28.
    for (const path of ["/trading/swing", "/portfolio-report/swing"]) {
      expect(parseRoute(path)).toEqual({ page: "trading" });
      expect(isSitePath(path)).toBe(true);
    }
    expect(parseRoute("/trading/2026-12-04")).toEqual({ page: "trading", date: "2026-12-04" });
  });

  it("routes the weekly recaps under the market section", () => {
    expect(parseRoute("/market/weekly")).toEqual({ page: "weekly" });
    expect(parseRoute("/market/weekly/2026-12-14")).toEqual({ page: "weekly", week: "2026-12-14" });
    expect(parseRoute("/market/weekly/latest")).toEqual({ page: "home" });
    for (const path of ["/market/weekly", "/market/weekly/2026-11-02"]) expect(pathOf(parseRoute(path))).toBe(path);
    expect(sectionOf(parseRoute("/market/weekly/2026-12-14"))).toBe("market");
    expect(routeMeta({ page: "weekly" }).noindex).toBeFalsy();
    expect(routeMeta({ page: "weekly", week: "2026-12-14" }, { title: "12월 3주차(12/14~12/17)", description: "d" })).toMatchObject({ title: "12월 3주차(12/14~12/17) — TM Reports", description: "d" });
    expect(isSitePath("/market/weekly/2026-12-14")).toBe(true);
  });

  it("tells site pages from unknown paths, so unknown ones can answer 404", () => {
    for (const path of ["/", "/market", "/market/2026-11-20", "/trading/2026-12-04", "/stocks/AMD", "/tools/vr", "/guide/vr-method", "/about", "/report"]) {
      expect(isSitePath(path)).toBe(true);
    }
    for (const path of ["/no-such-page", "/etf-research", "/swing-account", "/market/2026-11-20/extra", "/favicon.png"]) {
      expect(isSitePath(path)).toBe(false);
    }
  });

  it("builds stable slugs for sector and theme names", () => {
    expect(slugify("유틸리티 (Utilities)")).toBe("utilities");
    expect(slugify("경기소비재 (Consumer Discretionary)")).toBe("consumer-discretionary");
    expect(slugify("원전·전력망")).toBe("원전-전력망");
    expect(slugify("AI 반도체")).toBe("ai-반도체");
  });
});

describe("search exposure of generated pages", () => {
  it("keeps ticker, sector and theme pages out of search results", () => {
    expect(routeMeta({ page: "stock", ticker: "NVDA" }).noindex).toBe(true);
    expect(routeMeta({ page: "stock", ticker: "NVDA" }, { name: "Nvidia", description: "x" }).noindex).toBe(true);
    expect(routeMeta({ page: "sector", slug: "energy" }).noindex).toBe(true);
    expect(routeMeta({ page: "theme", slug: "ai-semiconductor" }).noindex).toBe(true);
  });

  it("keeps the dated report archive out of search results; the latest report page stays", () => {
    expect(routeMeta({ page: "market", date: "2026-12-07" }).noindex).toBe(true);
    expect(routeMeta({ page: "market" }).noindex).toBeFalsy();
  });

  it("keeps guides and tools indexable", () => {
    expect(routeMeta({ page: "guide", slug: "vr-method" }).noindex).toBeFalsy();
    expect(routeMeta({ page: "calculator", kind: "dca" }).noindex).toBeFalsy();
    expect(routeMeta({ page: "stocks" }).noindex).toBeFalsy();
  });

  it("keeps the VR calculator out of search results", () => {
    expect(routeMeta({ page: "vr" }).noindex).toBe(true);
  });
});
