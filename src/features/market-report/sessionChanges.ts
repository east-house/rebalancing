/**
 * "전일 대비 변화": what changed since the previous US session's report — market state and its
 * duration, moving-average and VIX crossings, breadth, sector/theme ranks and leaders, macro axes.
 * Everything is read from the two report bundles and the report index order; no dates are read,
 * converted or computed (the previous session is the next older index item with another marketDate).
 */
import type { MarketReportBundle, MarketReportIndexItem, MarketReportRow } from "../../api/marketReports";
import { signedPct } from "../../lib/format";

export interface ChangeParagraph { title: string; text: string }

const num = (row: MarketReportRow | null | undefined, key: string): number | null => {
  const value = row?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const str = (row: MarketReportRow | null | undefined, key: string): string => {
  const value = row?.[key];
  return value === null || value === undefined ? "" : String(value).trim();
};
const share = (value: number) => `${(value * 100).toFixed(1)}%`;
const shortName = (display: string, fallback: string) => display.split(" (")[0] || fallback;

/** Korean particle after a word: batchim picks the first form ("으로"/"은"/"이"), otherwise the second. */
function josa(word: string, withFinal: string, withoutFinal: string): string {
  const last = word.trim().replace(/['"’)\]]+$/, "").at(-1) ?? "";
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return `${word}${withoutFinal}`;
  const final = code % 28;
  // "로" also follows a ㄹ final (8): "~일로", "~선로".
  if (withoutFinal === "로" && final === 8) return `${word}로`;
  return `${word}${final ? withFinal : withoutFinal}`;
}

const VIX_LEVELS = [20, 25];
const RANK_MOVE_MIN = 2;
const BREADTH_FLAT_PP = 0.05;

/** The report of the previous US session: older index items that repeat this report's session are skipped. */
export function previousSessionReport(items: MarketReportIndexItem[], displayDate: string): MarketReportIndexItem | undefined {
  const at = items.findIndex((item) => item.displayDate === displayDate);
  if (at < 0) return undefined;
  const current = items[at]!;
  return items.slice(at + 1).find((item) => item.marketDate !== current.marketDate);
}

/** Number of consecutive US sessions, ending at this report, whose state equals this report's. */
function stateStreak(items: MarketReportIndexItem[], displayDate: string, state: string): number {
  const at = items.findIndex((item) => item.displayDate === displayDate);
  if (at < 0) return 0;
  const sessions = new Set<string>();
  for (const item of items.slice(at)) {
    if (sessions.has(item.marketDate)) continue;
    if (item.state !== state) break;
    sessions.add(item.marketDate);
  }
  return sessions.size;
}

function crossing(label: string, before: number | null, after: number | null): string {
  if (before === null || after === null) return "";
  if (before < 0 && after >= 0) return `S&P 500이 ${label}을 다시 회복했습니다.`;
  if (before >= 0 && after < 0) return `S&P 500이 ${label} 아래로 내려왔습니다.`;
  return "";
}

function vixCrossing(before: number | null, after: number | null): string {
  if (before === null || after === null) return "";
  for (const level of [...VIX_LEVELS].reverse()) {
    if (before < level && after >= level) return `VIX가 ${level}을 넘어섰습니다(${before.toFixed(1)} → ${after.toFixed(1)}).`;
    if (before >= level && after < level) return `VIX가 ${level} 아래로 내려왔습니다(${before.toFixed(1)} → ${after.toFixed(1)}).`;
  }
  return "";
}

function stateParagraph(report: MarketReportBundle, previous: MarketReportBundle, items: MarketReportIndexItem[]): ChangeParagraph {
  const now = report.summary.state;
  const before = previous.summary.state;
  const state = str(now, "state");
  const prevState = str(before, "state");
  const parts: string[] = [];
  if (state && prevState && state !== prevState) parts.push(`지수 국면이 전일 '${prevState}'에서 ${josa(`'${state}'`, "으로", "로")} 바뀌었습니다.`);
  else if (state) {
    const streak = stateStreak(items, report.displayDate, state);
    parts.push(streak >= 2 ? `'${state}' 국면이 ${streak}거래일째 이어졌습니다.` : `지수 국면은 전일과 같은 '${state}'입니다.`);
  }
  const risk = str(now, "risk_level");
  const prevRisk = str(before, "risk_level");
  if (risk && prevRisk && risk !== prevRisk) parts.push(`위험 수준은 '${prevRisk}'에서 ${josa(`'${risk}'`, "으로", "로")} 바뀌었습니다.`);
  const day = num(now, "sp500_return_1d");
  if (day !== null) parts.push(`S&P 500의 하루 수익률은 ${signedPct(day)}입니다.`);
  parts.push(
    crossing("50일선", num(before, "sp500_ma50_gap"), num(now, "sp500_ma50_gap")),
    crossing("200일선", num(before, "sp500_ma200_gap"), num(now, "sp500_ma200_gap")),
    vixCrossing(num(before, "vix"), num(now, "vix")),
  );
  return { title: "지수 국면", text: parts.filter(Boolean).join(" ") };
}

function breadthParagraph(report: MarketReportBundle, previous: MarketReportBundle): ChangeParagraph | null {
  const now = report.summary.state;
  const after = num(now, "breadth_above_ma50");
  const before = num(previous.summary.state, "breadth_above_ma50");
  if (after === null) return null;
  const parts: string[] = [];
  if (before !== null) {
    const diff = (after - before) * 100;
    parts.push(Math.abs(diff) < BREADTH_FLAT_PP
      ? `50일선 위 종목 비율은 ${share(after)}로 전일과 거의 같습니다.`
      : `50일선 위 종목 비율이 ${share(before)}에서 ${share(after)}로 ${Math.abs(diff).toFixed(1)}%p ${diff > 0 ? "늘었습니다" : "줄었습니다"}.`);
  } else parts.push(`50일선 위 종목 비율은 ${share(after)}입니다.`);
  const day = num(now, "sp500_return_1d");
  const rising = num(now, "breadth_positive_1d");
  if (day !== null && rising !== null) {
    if (day < 0 && rising > 0.5) parts.push(`지수는 내렸지만 하루 동안 오른 종목이 ${share(rising)}로 더 많아, 하락이 일부 대형주에 몰렸습니다.`);
    else if (day > 0 && rising < 0.5) parts.push(`지수는 올랐지만 오른 종목은 ${share(rising)}에 그쳐, 소수 종목이 지수를 끌어올렸습니다.`);
    else if (day < 0) parts.push(`하루 동안 오른 종목은 ${share(rising)}에 그쳐, 하락이 시장 전반에 퍼졌습니다.`);
    else parts.push(`하루 동안 오른 종목이 ${share(rising)}로, 상승이 여러 종목에 고르게 퍼졌습니다.`);
  }
  return { title: "시장 폭", text: parts.join(" ") };
}

interface Ranked { key: string; name: string; rank: number; leader: string }

function ranked(rows: MarketReportRow[], kind: "sector" | "theme"): Ranked[] {
  return rows
    .map((row) => ({
      key: str(row, kind),
      name: kind === "sector" ? shortName(str(row, "sector_display"), str(row, "sector")) : str(row, "theme"),
      rank: num(row, "rank") ?? Infinity,
      leader: str(row, "leader"),
    }))
    .filter((row) => row.key && Number.isFinite(row.rank))
    .sort((a, b) => a.rank - b.rank);
}

/** Top-group change plus the biggest climb and fall of at least RANK_MOVE_MIN places. */
function rankSentences(now: Ranked[], before: Ranked[], label: string): string[] {
  const prev = new Map(before.map((row) => [row.key, row]));
  const parts: string[] = [];
  const top = now[0];
  const prevTop = before[0];
  if (top && prevTop && top.key !== prevTop.key) parts.push(`1위 ${label}가 ${prevTop.name}에서 ${josa(top.name, "으로", "로")} 바뀌었습니다.`);
  else if (top) parts.push(`${josa(top.name, "이", "가")} ${label} 1위를 지켰습니다.`);
  const moves = now
    .map((row) => ({ row, from: prev.get(row.key)?.rank }))
    .filter((m): m is { row: Ranked; from: number } => m.from !== undefined && Math.abs(m.from - m.row.rank) >= RANK_MOVE_MIN);
  const up = [...moves].sort((a, b) => (b.from - b.row.rank) - (a.from - a.row.rank))[0];
  const down = [...moves].sort((a, b) => (a.from - a.row.rank) - (b.from - b.row.rank))[0];
  if (up && up.from > up.row.rank) parts.push(`${josa(up.row.name, "은", "는")} ${up.from}위에서 ${up.row.rank}위로 ${up.from - up.row.rank}계단 올랐습니다.`);
  if (down && down.from < down.row.rank) parts.push(`${josa(down.row.name, "은", "는")} ${down.from}위에서 ${down.row.rank}위로 ${down.row.rank - down.from}계단 내려갔습니다.`);
  return parts;
}

function leaderSentence(now: Ranked[], before: Ranked[]): string {
  const prev = new Map(before.map((row) => [row.key, row.leader]));
  const changed = now.filter((row) => row.leader && prev.get(row.key) && prev.get(row.key) !== row.leader).slice(0, 3);
  return changed.map((row) => `${row.name} 대장주가 ${prev.get(row.key)}에서 ${josa(row.leader, "으로", "로")} 바뀌었습니다.`).join(" ");
}

function themeMoveSentence(themes: MarketReportRow[]): string {
  const biggest = themes
    .filter((row) => num(row, "return_1d") !== null)
    .sort((a, b) => Math.abs(num(b, "return_1d")!) - Math.abs(num(a, "return_1d")!))[0];
  if (!biggest) return "";
  const headline = str(biggest, "move_headline");
  const sentence = `${str(biggest, "theme")} 테마가 1일 ${josa(signedPct(num(biggest, "return_1d")), "으로", "로")} 가장 크게 움직였습니다.`;
  return headline ? `${sentence} 같은 날 관련 보도로 "${headline}"가 있었습니다.` : sentence;
}

function groupParagraph(report: MarketReportBundle, previous: MarketReportBundle): ChangeParagraph | null {
  const sectors = ranked(report.sectors, "sector");
  const prevSectors = ranked(previous.sectors, "sector");
  const parts = [
    ...rankSentences(sectors, prevSectors, "섹터"),
    leaderSentence(sectors, prevSectors),
    ...rankSentences(ranked(report.themes, "theme"), ranked(previous.themes, "theme"), "테마"),
    themeMoveSentence(report.themes),
  ].filter(Boolean);
  return parts.length ? { title: "섹터·테마 순위", text: parts.join(" ") } : null;
}

function macroParagraph(report: MarketReportBundle, previous: MarketReportBundle): ChangeParagraph | null {
  const before = new Map((previous.macroAxes ?? []).map((row) => [str(row, "axis"), str(row, "status")]));
  const changed = (report.macroAxes ?? [])
    .filter((row) => before.get(str(row, "axis")) && before.get(str(row, "axis")) !== str(row, "status"))
    .map((row) => `${josa(`${str(row, "axis")} 축`, "이", "가")} '${before.get(str(row, "axis"))}'에서 ${josa(`'${str(row, "status")}'`, "으로", "로")} 바뀌었습니다.`);
  return changed.length ? { title: "경제 배경", text: changed.join(" ") } : null;
}

/**
 * Paragraphs on what changed since `previous`, the report of the previous US session. `items` is the
 * report index (newest first), used only to count how long the state has lasted.
 */
export function sessionChanges(report: MarketReportBundle, previous: MarketReportBundle | undefined, items: MarketReportIndexItem[]): ChangeParagraph[] {
  const at = items.findIndex((item) => item.displayDate === report.displayDate);
  const older = at < 0 ? undefined : items[at + 1];
  if (older && older.marketDate === report.marketDate) {
    return [{ title: "새 거래 없음", text: `미국장이 열리지 않아 새 거래 자료가 없습니다. 수치와 순위는 ${older.displayDate} 리포트와 같은 미국장(${report.marketDate}) 기준이며, 전일 대비 변화는 그 리포트에서 봅니다.` }];
  }
  if (!previous) return [];
  return [
    stateParagraph(report, previous, items),
    breadthParagraph(report, previous),
    groupParagraph(report, previous),
    macroParagraph(report, previous),
  ].filter((paragraph): paragraph is ChangeParagraph => Boolean(paragraph?.text));
}
