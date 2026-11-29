import type { MarketReportBundle, MarketReportIndexItem, MarketReportRow } from "../../api/marketReports";
import { rowNumber, rowText } from "../market-report/rowValues";

/**
 * What changed since the previous report, for the home page. Uses only values already in the
 * reports: the previous index entry's state/risk, and the 1-session rank change the report
 * pipeline stores on each sector/theme row. No dates are computed here.
 */
export interface RankMove {
  kind: "sector" | "theme";
  name: string;
  rank: number;
  change: number;
}

export interface ReportChanges {
  previousDate: string | null;
  state: { before: string; after: string } | null;
  risk: { before: string; after: string } | null;
  newLeaders: RankMove[];
  risers: RankMove[];
  fallers: RankMove[];
}

const MAX_MOVES = 3;

function moves(rows: MarketReportRow[], kind: RankMove["kind"], nameKey: string): RankMove[] {
  return rows.flatMap((row) => {
    const rank = rowNumber(row, "rank"), change = rowNumber(row, "rank_change_1d");
    return rank === null || change === null ? [] : [{ kind, name: rowText(row, nameKey), rank, change }];
  });
}

export function reportChanges(report: MarketReportBundle, previous: MarketReportIndexItem | null): ReportChanges {
  const state = rowText(report.summary.state, "state", "");
  const risk = rowText(report.summary.state, "risk_level", "");
  const all = [...moves(report.sectors, "sector", "sector_display"), ...moves(report.themes, "theme", "theme")];
  const bySize = (a: RankMove, b: RankMove) => Math.abs(b.change) - Math.abs(a.change) || a.rank - b.rank;
  return {
    previousDate: previous?.displayDate ?? null,
    state: previous?.state && state ? { before: previous.state, after: state } : null,
    risk: previous?.riskLevel && risk ? { before: previous.riskLevel, after: risk } : null,
    newLeaders: all.filter((move) => move.rank === 1 && move.change > 0),
    risers: all.filter((move) => move.change > 0 && move.rank !== 1).sort(bySize).slice(0, MAX_MOVES),
    fallers: all.filter((move) => move.change < 0).sort(bySize).slice(0, MAX_MOVES),
  };
}
