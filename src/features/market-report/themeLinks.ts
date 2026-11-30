/**
 * Connects the theme ranking to the sector ranking. A theme is a hand-picked basket of 5–10 stocks
 * that already sit inside GICS sectors, so a theme rank is not independent evidence: it is checked
 * against the rank of the sectors its members belong to. No dates are read or converted.
 */
import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { NO_LEADER_TERM } from "../../lib/marketTerms";

/**
 * Theme members (config/market-report.yaml `themes`, kept in sync by themeLinks.test.ts) and the
 * GICS sector of each member, using the pipeline's English sector keys.
 */
export const THEME_MEMBER_SECTORS: Record<string, Record<string, string>> = {
  "우주·위성": {
    RKLB: "Industrials", ASTS: "Communication Services", LUNR: "Industrials", RDW: "Industrials", PL: "Industrials",
    IRDM: "Communication Services", VSAT: "Information Technology", BA: "Industrials", LMT: "Industrials", NOC: "Industrials",
  },
  "AI 반도체": {
    NVDA: "Information Technology", AMD: "Information Technology", AVGO: "Information Technology", MRVL: "Information Technology",
    MU: "Information Technology", TSM: "Information Technology", ASML: "Information Technology", ARM: "Information Technology",
  },
  "사이버보안": {
    PANW: "Information Technology", CRWD: "Information Technology", FTNT: "Information Technology",
    ZS: "Information Technology", OKTA: "Information Technology", CHKP: "Information Technology",
  },
  "원전·전력망": {
    CEG: "Utilities", VST: "Utilities", NRG: "Utilities", CCJ: "Energy",
    BWXT: "Industrials", GEV: "Industrials", ETN: "Industrials", PWR: "Industrials",
  },
  "방산": {
    RTX: "Industrials", LMT: "Industrials", NOC: "Industrials", GD: "Industrials", LHX: "Industrials", AVAV: "Industrials", KTOS: "Industrials",
  },
  "로봇·자동화": {
    ISRG: "Health Care", ROK: "Industrials", TER: "Information Technology", SYM: "Industrials", PATH: "Information Technology",
  },
  "데이터센터": {
    EQIX: "Real Estate", DLR: "Real Estate", VRT: "Industrials", ANET: "Information Technology", AVGO: "Information Technology", CCI: "Real Estate",
  },
  "바이오테크": {
    REGN: "Health Care", VRTX: "Health Care", GILD: "Health Care", AMGN: "Health Care", BIIB: "Health Care", MRNA: "Health Care",
  },
};

/** Ranks 1..TOP_RANKS count as "top" for both rankings; the bottom BOTTOM_RANKS sectors as weak. */
export const TOP_RANKS = 3;
const BOTTOM_RANKS = 3;

const str = (row: MarketReportRow | null | undefined, key: string): string => {
  const value = row?.[key];
  return value === null || value === undefined ? "" : String(value).trim();
};
const rankOf = (row: MarketReportRow | null | undefined): number | null => {
  const value = row?.["rank"];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const shortName = (display: string, fallback: string) => display.split(" (")[0] || fallback;

/** Sectors holding at least a third of a theme's members, most members first. */
export function themeSectorKeys(theme: string): string[] {
  const members = Object.values(THEME_MEMBER_SECTORS[theme] ?? {});
  const counts = new Map<string, number>();
  for (const sector of members) counts.set(sector, (counts.get(sector) ?? 0) + 1);
  return [...counts.entries()]
    .filter(([, count]) => count * 3 >= members.length)
    .sort((a, b) => b[1] - a[1])
    .map(([sector]) => sector);
}

export interface SectorRef { key: string; name: string; rank: number | null }

function sectorRefs(report: MarketReportBundle): (key: string) => SectorRef {
  const rows = new Map(report.sectors.map((row) => [str(row, "sector"), row]));
  return (key) => {
    const row = rows.get(key);
    return { key, name: shortName(str(row, "sector_display"), key), rank: rankOf(row) };
  };
}

/** "산업재 9위 · 유틸리티 6위" — the sectors a theme belongs to, with today's sector rank. */
export function themeSectorLabel(report: MarketReportBundle, theme: string): string {
  const ref = sectorRefs(report);
  return themeSectorKeys(theme)
    .map((key) => ref(key))
    .map((sector) => (sector.rank === null ? sector.name : `${sector.name} ${sector.rank}위`))
    .join(" · ");
}

export type ThemeStrength = "섹터도 상위권" | "섹터 중위권" | "섹터 하위권" | "섹터 자료 없음";

export interface ThemeLink {
  theme: string;
  rank: number;
  sectors: SectorRef[];
  strength: ThemeStrength;
  /** Theme return over 20 days relative to the S&P 500. */
  relative20: number | null;
  leader: string | null;
  /** Name of the sector whose leader is the same stock as this theme's leader. */
  sharedWith: string | null;
}

/** The pipeline writes "강세 종목 없음"; the site shows it as NO_LEADER_TERM (lib/marketTerms.ts). */
const NO_LEADER = new Set([NO_LEADER_TERM, "강세 종목 없음"]);
const qualifies = (row: MarketReportRow | undefined) => Boolean(row && str(row, "company_ticker") && !NO_LEADER.has(str(row, "company_ticker")));

function strengthOf(sectors: SectorRef[], sectorCount: number): ThemeStrength {
  const ranks = sectors.map((sector) => sector.rank).filter((rank): rank is number => rank !== null);
  if (!ranks.length) return "섹터 자료 없음";
  const best = Math.min(...ranks);
  if (best <= TOP_RANKS) return "섹터도 상위권";
  if (best > sectorCount - BOTTOM_RANKS) return "섹터 하위권";
  return "섹터 중위권";
}

const relativeOf = (row: MarketReportRow) => {
  const value = row["relative_20d"];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

/** Themes (the top ones by default), each checked against the rank of the sectors its members belong to. */
export function themeLinks(report: MarketReportBundle, topRanks = TOP_RANKS): ThemeLink[] {
  const ref = sectorRefs(report);
  const leaderOf = (scope: string, group: string) => report.leaders.find((row) => str(row, "scope") === scope && str(row, "group") === group);
  return report.themes
    .map((row) => ({ theme: str(row, "theme"), rank: rankOf(row), relative20: relativeOf(row) }))
    .filter((row): row is { theme: string; rank: number; relative20: number | null } => Boolean(row.theme) && row.rank !== null && row.rank <= topRanks)
    .sort((a, b) => a.rank - b.rank)
    .map(({ theme, rank, relative20 }) => {
      const sectors = themeSectorKeys(theme).map(ref);
      const leaderRow = leaderOf("theme", theme);
      const leader = qualifies(leaderRow) ? str(leaderRow, "company_ticker") : null;
      const ticker = str(leaderRow, "ticker");
      const shared = leader && ticker
        ? report.leaders.find((row) => str(row, "scope") === "sector" && str(row, "ticker") === ticker && qualifies(row))
        : undefined;
      return {
        theme,
        rank,
        sectors,
        strength: strengthOf(sectors, report.sectors.length),
        relative20,
        leader,
        sharedWith: shared ? ref(str(shared, "group")).name : null,
      };
    });
}

/** Themes that explain a sector leader: themes it is a member of, and top themes centred on its sector. */
export function linkedThemes(report: MarketReportBundle, sectorKey: string, ticker: string, topRanks = TOP_RANKS): string[] {
  const ranked = report.themes
    .map((row) => ({ theme: str(row, "theme"), rank: rankOf(row) }))
    .filter((row): row is { theme: string; rank: number } => Boolean(row.theme) && row.rank !== null)
    .sort((a, b) => a.rank - b.rank);
  const member = ranked.filter((row) => ticker && THEME_MEMBER_SECTORS[row.theme]?.[ticker]);
  const sameSector = ranked.filter((row) => row.rank <= topRanks && themeSectorKeys(row.theme).includes(sectorKey) && !member.includes(row));
  return [
    ...member.map((row) => `${row.theme} ${row.rank}위 구성 종목`),
    ...sameSector.map((row) => `${row.theme} ${row.rank}위와 같은 섹터`),
  ];
}

const names = (links: ThemeLink[]) => links.map((link) => link.theme).join("·");

export interface LinkVerdict { lead: string; points: string[] }

/**
 * The theme–sector conclusion: a one-line lead (does the top themes' strength show up in their
 * sectors?) and one short point per group — top, middle and bottom sectors, and themes ranked high
 * while trailing the S&P 500.
 */
export function linkVerdict(links: ThemeLink[], topRanks = TOP_RANKS): LinkVerdict | null {
  const known = links.filter((link) => link.strength !== "섹터 자료 없음");
  if (!known.length) return null;
  const by = (strength: ThemeStrength) => known.filter((link) => link.strength === strength);
  const aligned = by("섹터도 상위권");
  const middle = by("섹터 중위권");
  const bottom = by("섹터 하위권");
  const lagging = known.filter((link) => link.relative20 !== null && link.relative20 < 0);
  const lead = !aligned.length
    ? "테마 강세, 업종 전반으로는 확산 안 됨"
    : aligned.length === known.length ? "테마와 업종 흐름이 같은 방향" : "테마 강세, 일부 업종에서만 확인";
  return {
    lead,
    points: [
      aligned.length ? `${names(aligned)}: 관련 섹터도 상위 ${topRanks}위 안입니다.` : "",
      middle.length ? `${names(middle)}: 관련 섹터가 중위권입니다.` : "",
      bottom.length ? `${names(bottom)}: 관련 섹터가 하위권이라 소수 종목 중심의 움직임입니다.` : "",
      lagging.length ? `${names(lagging)}: 순위는 높지만 20일 수익률이 S&P 500보다 낮습니다.` : "",
    ].filter(Boolean),
  };
}
