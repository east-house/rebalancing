/**
 * "오늘의 판단": what the report's numbers add up to — a general response principle for the
 * market state, the character of the sector rotation, the signals that would change the view and
 * the leaders of the strongest groups. Everything is derived from the report bundle on display;
 * nothing here is a buy or sell recommendation. No dates are read or converted.
 */
import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { NO_LEADER_TERM } from "../../lib/marketTerms";

const num = (row: MarketReportRow | null | undefined, key: string): number | null => {
  const value = row?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const str = (row: MarketReportRow | null | undefined, key: string): string => {
  const value = row?.[key];
  return value === null || value === undefined ? "" : String(value).trim();
};
const signed = (value: number, digits = 1) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(digits)}%`;
const shortName = (display: string, fallback: string) => display.split(" (")[0] || fallback;

/** General response principles per market state (display terms, see lib/marketTerms.ts). */
const POSTURE: Record<string, string> = {
  "하락 추세": "지수가 추세를 회복하기 전까지는 신규 매수를 나눠서 작게 하고 손절 기준을 짧게 두는 구간입니다. 반등이 나와도 50일선을 되찾기 전에는 추세 전환으로 보지 않습니다.",
  "조정": "고점 대비 의미 있게 내려온 조정 구간입니다. 추격 매수보다 지지선 확인 뒤 나눠서 접근하고, 상대강도 상위 업종을 중심으로 관찰합니다.",
  "눌림목": "200일선 위 상승 구조는 유지된 단기 조정입니다. 50일선 부근에서 지지되는지가 핵심이며, 이탈하면 조정 국면으로 넘어갈 수 있습니다.",
  "기술적 반등": "장기 이동평균선을 회복하려는 반등 구간입니다. 200일선 안착과 고점 회복을 확인하기 전까지는 비중을 서두르지 않습니다.",
  "상승 확산": "지수가 고점 근처에서 다수 종목이 함께 오르는, 추세 추종에 우호적인 구간입니다. 상위 섹터 대장주의 눌림을 관찰하되 과열 종목 추격은 피합니다.",
  "상승 집중": "지수는 고점 근처지만 소수 대형주가 끌고 있습니다. 지수만 보고 따라가기보다 상승이 다른 종목으로 퍼지는지 확인합니다.",
  "상승 추세": "지수가 이동평균선 위에서 상승 추세를 이어 가는 구간입니다. 20일선·50일선 지지를 기준으로 추세 유지 여부를 확인합니다.",
};

export function posture(state: string, risk: string): string {
  const base = POSTURE[state] ?? "시장 국면 판정 자료가 없어 지수와 시장 폭을 직접 확인해야 합니다.";
  return risk === "높음" ? `${base} 위험 수준이 높아 변동성이 크므로 평소보다 포지션 크기를 작게 잡는 것이 일반적입니다.` : base;
}

/** GICS sectors by character (sector keys are the pipeline's English names). */
const SECTOR_STYLE: Record<string, "방어" | "경기민감" | "성장"> = {
  Utilities: "방어", "Consumer Staples": "방어", "Health Care": "방어", "Real Estate": "방어",
  Energy: "경기민감", Materials: "경기민감", Industrials: "경기민감", Financials: "경기민감", "Consumer Discretionary": "경기민감",
  "Information Technology": "성장", "Communication Services": "성장",
};
const ROTATION_TOP = 5;
const ROTATION_BOTTOM = 3;

export interface Rotation { verdict: string; detail: string }

export function rotation(sectors: MarketReportRow[]): Rotation | null {
  const ranked = sectors.filter((row) => num(row, "rank") !== null).sort((a, b) => (num(a, "rank") ?? 0) - (num(b, "rank") ?? 0));
  if (ranked.length < ROTATION_TOP + ROTATION_BOTTOM) return null;
  const top = ranked.slice(0, ROTATION_TOP);
  const bottom = ranked.slice(-ROTATION_BOTTOM);
  const defensive = top.filter((row) => SECTOR_STYLE[str(row, "sector")] === "방어").length;
  const verdict = defensive >= 3
    ? "방어주 중심의 위험회피형 순환"
    : defensive <= 1 ? "경기민감·성장주 중심의 위험선호형 순환" : "방어주와 경기민감주가 섞인 혼재 구간";
  const name = (row: MarketReportRow) => shortName(str(row, "sector_display"), str(row, "sector"));
  return {
    verdict,
    detail: `상대강도 상위 ${ROTATION_TOP}개 중 방어 업종이 ${defensive}개입니다(${top.map(name).join("·")}). 하위는 ${bottom.map(name).join("·")}입니다.`,
  };
}

export interface Signal { label: string; current: string; met: boolean | null }

const macro = (report: MarketReportBundle, series: string) => report.macro.find((row) => str(row, "series") === series);

/** Same thresholds as the pipeline's market-state rules (market_state.py). */
const HIGH_VIX = 25;
const BROAD_BREADTH = 0.55;

/** Conditions that, together, mark a return to a healthier market. */
export function turnSignals(report: MarketReportBundle): Signal[] {
  const state = report.summary.state;
  const gap50 = num(state, "sp500_ma50_gap");
  const vix = num(state, "vix");
  const breadth = num(state, "breadth_above_ma50");
  const spread = macro(report, "BAMLH0A0HYM2");
  const spreadValue = num(spread, "value");
  const spreadChange = num(spread, "change");
  const missing = "자료 없음";
  return [
    { label: "S&P 500 50일선 회복", current: gap50 === null ? missing : `50일선 대비 ${signed(gap50)}`, met: gap50 === null ? null : gap50 >= 0 },
    { label: `VIX ${HIGH_VIX} 미만`, current: vix === null ? missing : `VIX ${vix.toFixed(1)}`, met: vix === null ? null : vix < HIGH_VIX },
    { label: `50일선 위 종목 비율 ${Math.round(BROAD_BREADTH * 100)}% 이상`, current: breadth === null ? missing : `${(breadth * 100).toFixed(1)}%`, met: breadth === null ? null : breadth >= BROAD_BREADTH },
    {
      label: "하이일드 스프레드 축소",
      current: spreadValue === null || spreadChange === null ? missing : `${spreadValue.toFixed(2)}%p, 직전 대비 ${spreadChange > 0 ? "+" : ""}${spreadChange.toFixed(2)}%p`,
      met: spreadChange === null ? null : spreadChange < 0,
    },
  ];
}

export interface Evidence { label: string; value: string }

/** The numbers behind the state: index position, rates and inflation, volatility and credit. */
export function evidence(report: MarketReportBundle): Evidence[] {
  const state = report.summary.state;
  const drawdown = num(state, "sp500_drawdown_52w");
  const return20 = num(state, "sp500_return_20d");
  const tenYear = num(macro(report, "DGS10"), "value");
  const cpi = num(macro(report, "CPIAUCSL"), "value");
  const vix = num(state, "vix");
  const spread = num(macro(report, "BAMLH0A0HYM2"), "value");
  const join = (parts: string[]) => parts.filter(Boolean).join(", ");
  return [
    { label: "지수", value: join([drawdown !== null ? `S&P 500 52주 고점 대비 ${signed(drawdown)}` : "", return20 !== null ? `20일 ${signed(return20)}` : ""]) },
    { label: "금리·물가", value: join([tenYear !== null ? `10년물 금리 ${tenYear.toFixed(2)}%` : "", cpi !== null ? `CPI 전년비 ${cpi.toFixed(2)}%` : ""]) },
    { label: "변동성·신용", value: join([vix !== null ? `VIX ${vix.toFixed(1)}` : "", spread !== null ? `하이일드 스프레드 ${spread.toFixed(2)}%p` : ""]) },
  ].filter((item) => item.value);
}

function groupRanks(report: MarketReportBundle): (row: MarketReportRow) => number {
  const ranks = new Map<string, number>();
  for (const row of report.sectors) ranks.set(`sector:${str(row, "sector")}`, num(row, "rank") ?? Infinity);
  for (const row of report.themes) ranks.set(`theme:${str(row, "theme")}`, num(row, "rank") ?? Infinity);
  return (row) => ranks.get(`${str(row, "scope")}:${str(row, "group")}`) ?? Infinity;
}

/** Leaders table order: sectors then themes, each by the group's own rank. */
export function leadersByRank(report: MarketReportBundle): MarketReportRow[] {
  const rankOf = groupRanks(report);
  const scopeOrder = (row: MarketReportRow) => (str(row, "scope") === "sector" ? 0 : 1);
  return [...report.leaders].sort((a, b) => scopeOrder(a) - scopeOrder(b) || rankOf(a) - rankOf(b));
}

export interface Candidate { key: string; group: string; leader: string; phase: string; ma20Gap: number | null; riskNote: string }

/** Leaders of the top sectors and themes that met the leader condition. */
export function candidates(report: MarketReportBundle, topRanks = 3): Candidate[] {
  const rankOf = groupRanks(report);
  return leadersByRank(report)
    .filter((row) => rankOf(row) <= topRanks && str(row, "company_ticker") && str(row, "company_ticker") !== NO_LEADER_TERM)
    .map((row) => ({
      key: `${str(row, "scope")}-${str(row, "group")}`,
      group: `${str(row, "scope") === "sector" ? "섹터" : "테마"} ${rankOf(row)}위 · ${shortName(str(row, "group_display"), str(row, "group"))}`,
      leader: str(row, "company_ticker"),
      phase: str(row, "chart_phase"),
      ma20Gap: num(row, "ma20_gap"),
      riskNote: str(row, "risk_note"),
    }));
}
