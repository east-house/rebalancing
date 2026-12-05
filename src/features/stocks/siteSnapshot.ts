/**
 * Site snapshot: per-instrument and per-sector/theme history derived from the published daily
 * market reports. Built once per deploy by scripts/site/buildSite.ts and served as a static file
 * (/data/site/snapshot.json), so stock and sector pages cost no Worker or R2 requests.
 *
 * Dates are copied verbatim from the reports (displayDate = Korean report date, marketDate =
 * US session date); nothing here converts or re-derives dates.
 */
import type { MarketReportBundle, MarketReportIndexItem, MarketReportRow } from "../../api/marketReports";
import { slugify } from "../../app/routes";
import { isIndexSymbol, standardTicker } from "../../lib/ticker";

export const SNAPSHOT_PATH = "/data/site/snapshot.json";

export interface LeaderEntry {
  date: string;
  marketDate: string;
  scope: "sector" | "theme";
  group: string;
  slug: string;
  score: number | null;
  phase: string;
  /** The leader's own move on the report's US session. Null for reports before 2026-12-03. */
  return1d: number | null;
  return20d: number | null;
  return60d: number | null;
  rsi14: number | null;
  ma20Gap: number | null;
  volumeRatio: number | null;
  riskNote: string;
}

export interface QuoteEntry {
  date: string;
  marketDate: string;
  close: number | null;
  return1d: number | null;
  return20d: number | null;
  return60d: number | null;
  phase: string;
  ma200Gap: number | null;
  rsi14: number | null;
}

export interface InstrumentRecord {
  ticker: string;
  name: string;
  kind: "stock" | "index" | "etf";
  category?: string;
  /** Theme names this ETF is the reference (proxy) for. */
  proxyFor?: string[];
  leaderships: LeaderEntry[];
  quotes: QuoteEntry[];
}

export interface GroupEntry {
  date: string;
  marketDate: string;
  rank: number | null;
  score: number | null;
  leader: string;
  leaderTicker: string;
  leaderPhase: string;
  quality: string;
  /** Day move on the report's US session, and versus the S&P 500 (sectors only). */
  return1d: number | null;
  relative1d: number | null;
  /** Rank places gained since the previous session (positive = moved up). */
  rankChange1d: number | null;
  /** Rank places gained over five sessions (positive = moved up). */
  rankChange5d: number | null;
  return5d: number | null;
  return20d: number | null;
  relative20d: number | null;
  breadth50: number | null;
  members: number | null;
}

export interface GroupRecord {
  kind: "sector" | "theme";
  slug: string;
  name: string;
  proxy?: string;
  history: GroupEntry[];
}

export interface SiteSnapshot {
  schemaVersion: 1;
  builtAt: string;
  latestReportDate: string;
  reports: Array<Pick<MarketReportIndexItem, "displayDate" | "marketDate" | "state" | "riskLevel" | "topSector" | "topTheme">>;
  instruments: InstrumentRecord[];
  groups: GroupRecord[];
}

const str = (row: MarketReportRow, key: string): string => {
  const value = row[key];
  return value === null || value === undefined ? "" : String(value);
};
const num = (row: MarketReportRow, key: string): number | null => {
  const value = row[key];
  // 4 decimals keep every displayed value exact (percent with 1-2 digits, scores, prices) and halve the file.
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 1e4) / 1e4 : null;
};

/** "Consolidated Edison (ED)" → "ED" */
export function tickerOf(label: string): string {
  const raw = /\(([A-Z0-9.^=-]{1,12})\)\s*$/.exec(label)?.[1];
  return raw ? standardTicker(raw) : "";
}

/** Reports must be newest first (the order of reportsAvailableForKoreaDate). */
export function buildSnapshot(index: MarketReportIndexItem[], reports: MarketReportBundle[], builtAt: string): SiteSnapshot {
  const instruments = new Map<string, InstrumentRecord>();
  const groups = new Map<string, GroupRecord>();
  const instrument = (ticker: string, name: string, kind: InstrumentRecord["kind"]) => {
    let record = instruments.get(ticker);
    if (!record) { record = { ticker, name, kind, leaderships: [], quotes: [] }; instruments.set(ticker, record); }
    if (!record.name && name) record.name = name;
    return record;
  };

  for (const report of reports) {
    const date = report.displayDate, marketDate = report.marketDate;
    for (const row of report.leaders) {
      const ticker = str(row, "ticker") ? standardTicker(str(row, "ticker")) : tickerOf(str(row, "company_ticker"));
      if (!ticker) continue;
      const scope = str(row, "scope") === "theme" ? "theme" : "sector";
      const group = str(row, "group_display") || str(row, "group");
      instrument(ticker, str(row, "name"), "stock").leaderships.push({
        date, marketDate, scope, group, slug: slugify(group), score: num(row, "leader_score"), phase: str(row, "chart_phase"),
        return1d: num(row, "return_1d"), return20d: num(row, "return_20d"), return60d: num(row, "return_60d"), rsi14: num(row, "rsi14"),
        ma20Gap: num(row, "ma20_gap"), volumeRatio: num(row, "volume_ratio_20"), riskNote: str(row, "risk_note"),
      });
    }
    for (const row of [...report.indices, ...report.risks]) {
      const raw = str(row, "ticker");
      if (!raw) continue;
      const record = instrument(standardTicker(raw), str(row, "name"), isIndexSymbol(raw) ? "index" : "etf");
      record.category ||= str(row, "category");
      record.quotes.push({
        date, marketDate, close: num(row, "close"), return1d: num(row, "return_1d"), return20d: num(row, "return_20d"),
        return60d: num(row, "return_60d"), phase: str(row, "chart_phase"), ma200Gap: num(row, "ma200_gap"), rsi14: num(row, "rsi14"),
      });
    }
    const addGroups = (rows: MarketReportRow[], kind: "sector" | "theme") => {
      for (const row of rows) {
        const name = kind === "sector" ? str(row, "sector_display") || str(row, "sector") : str(row, "theme");
        if (!name) continue;
        const slug = slugify(name), key = `${kind}:${slug}`;
        let record = groups.get(key);
        if (!record) { record = { kind, slug, name, history: [] }; groups.set(key, record); }
        const proxy = kind === "theme" ? str(row, "proxy") : "";
        if (proxy) {
          record.proxy ||= proxy;
          const etf = instruments.get(proxy) ?? instrument(proxy, proxy, "etf");
          etf.proxyFor = [...new Set([...(etf.proxyFor ?? []), name])];
        }
        const leader = str(row, "leader");
        record.history.push({
          date, marketDate, rank: num(row, "rank"), score: num(row, kind === "sector" ? "sector_score" : "theme_score"),
          leader, leaderTicker: tickerOf(leader), leaderPhase: str(row, "leader_phase"), quality: str(row, "leadership_quality"),
          return1d: num(row, "return_1d"), relative1d: num(row, "relative_1d"), rankChange1d: num(row, "rank_change_1d"), rankChange5d: num(row, "rank_change_5d"),
          return5d: num(row, "return_5d"), return20d: num(row, "return_20d"), relative20d: num(row, "relative_20d"),
          breadth50: num(row, "above_ma50_breadth"), members: num(row, kind === "sector" ? "constituents" : "members_available"),
        });
      }
    };
    addGroups(report.sectors, "sector");
    addGroups(report.themes, "theme");
  }

  const latest = index[0];
  return {
    schemaVersion: 1,
    builtAt,
    latestReportDate: latest?.displayDate ?? "",
    reports: index.map(({ displayDate, marketDate, state, riskLevel, topSector, topTheme }) => ({ displayDate, marketDate, state, riskLevel, topSector, topTheme })),
    instruments: [...instruments.values()].sort((a, b) => b.leaderships.length - a.leaderships.length || a.ticker.localeCompare(b.ticker)),
    groups: [...groups.values()].sort((a, b) => a.kind.localeCompare(b.kind) || (a.history[0]?.rank ?? 99) - (b.history[0]?.rank ?? 99)),
  };
}

let pending: Promise<SiteSnapshot> | null = null;
let primed: SiteSnapshot | null = null;

/** Prerender hook: make the snapshot available synchronously (no fetch) for server rendering. */
export function primeSiteSnapshot(snapshot: SiteSnapshot): void {
  primed = snapshot;
  pending = Promise.resolve(snapshot);
}

export function peekSiteSnapshot(): SiteSnapshot | null { return primed; }

export function loadSiteSnapshot(fetcher: typeof fetch = fetch): Promise<SiteSnapshot> {
  pending ??= fetcher(SNAPSHOT_PATH, { headers: { accept: "application/json" } })
    .then(async (response) => {
      if (!response.ok) throw new Error(`종목 자료를 불러오지 못했습니다 (${response.status}).`);
      const value = await response.json() as SiteSnapshot;
      if (value.schemaVersion !== 1 || !Array.isArray(value.instruments)) throw new Error("지원하지 않는 종목 자료 형식입니다.");
      return value;
    })
    .catch((error) => { pending = null; throw error; });
  return pending;
}

/** Test hook: forget the cached snapshot. */
export function resetSiteSnapshot(): void { pending = null; primed = null; }
