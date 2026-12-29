import { BarChart3, CircleCheck, CircleDashed, CircleMinus, Maximize2 } from "lucide-react";
import type { SyntheticEvent } from "react";

import { StackTable } from "../../components/ui/table";
import type { MarketReportBundle } from "../../api/marketReports";
import { standardTicker } from "../../lib/ticker";
import { TitleWithInfo } from "./InfoTip";
import { turnSignals, type Signal } from "./outlookRules";
import { CHART_PHASES, koreanDate, number, pct, phaseClass, text } from "./reportFormat";

// Pixel size of the published dashboard PNG; reserves its box so the page does not jump when it loads.
export const DASHBOARD_WIDTH = 2418;
export const DASHBOARD_HEIGHT = 1618;

export const dashboardSrc = (report: MarketReportBundle) => report.dashboardImage ?? `/api/market-reports/${report.displayDate}/dashboard`;

/** Falls back to the static PNG once, then hides the image. */
export function showStaticDashboard(event: SyntheticEvent<HTMLImageElement>, displayDate: string) {
  const image = event.currentTarget;
  if (image.dataset.fallback !== "true") {
    image.dataset.fallback = "true";
    image.src = `/data/market-reports/${displayDate}.png`;
  } else {
    image.hidden = true;
  }
}

/**
 * Risk assets do not read like stocks: a rising VIX is rising fear, a rising dollar weighs on
 * risk assets. Each row says which way is which instead of a stock trend phase colour.
 */
const RISK_READING: Record<string, string> = {
  "^VIX": "오르면 시장 불안 확대",
  HYG: "오르면 신용 위험 완화(위험선호)",
  LQD: "오르면 금리·신용 부담 완화",
  UUP: "오르면 달러 강세, 위험자산에 부담",
  "CL=F": "오르면 에너지에 우호, 물가·비용 부담",
  "GC=F": "오르면 안전자산 선호",
};
/** Korean names for the pipeline's English instrument names, by ticker; unknown tickers keep the pipeline name. */
export const NAMES: Record<string, string> = {
  "^GSPC": "S&P 500", "^NDX": "나스닥100", "^DJI": "다우존스", "^RUT": "러셀2000", RSP: "S&P 500 동일가중",
  "^VIX": "VIX(변동성 지수)", HYG: "하이일드 회사채", LQD: "투자등급 회사채", UUP: "달러", "CL=F": "WTI 원유", "GC=F": "금",
};
const nameOf = (ticker: string, fallback: string) => NAMES[ticker] ?? fallback;

/** VIX is a volatility index, not a price: a stock trend phase does not describe it. */
const NO_PHASE_TICKERS = new Set(["^VIX"]);

function SignalIcon({ met }: { met: Signal["met"] }) {
  if (met === null) return <CircleMinus size={16} aria-label="자료 없음" />;
  return met ? <CircleCheck size={16} aria-label="충족" className="is-met" /> : <CircleDashed size={16} aria-label="미충족" />;
}

function breadthAudit(report: MarketReportBundle): string {
  const value = report.quality?.ma50_breadth;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const audit = value as Record<string, unknown>;
  const start = typeof audit.window_start === "string" ? audit.window_start : "";
  const end = typeof audit.window_end === "string" ? audit.window_end : "";
  if (!start || !end) return "";
  const eligible = typeof audit.eligible_count === "number" ? audit.eligible_count : "—";
  const universe = typeof audit.universe_count === "number" ? audit.universe_count : "—";
  return ` 현재 계산 ${koreanDate(start)}~${koreanDate(end)} · ${eligible}/${universe}종목 · 원자료 검증 ${audit.passed === true ? "통과" : "확인 필요"}`;
}

/** Step 2 · 근거: index against breadth, the chart, risk assets and the signals that would change the view. */
export default function MarketStructureSection({ report, onExpandChart }: { report: MarketReportBundle; onExpandChart: () => void }) {
  const signals = turnSignals(report);
  const metCount = signals.filter((signal) => signal.met).length;
  return (
    <section className="report-section" id="structure">
      <div className="report-section__head">
        <div>
          <TitleWithInfo
            title="지수 추세와 위험"
            label="지수 추세와 위험 읽기"
            info={<>
              <b>1일</b>은 오늘 방향, <b>20일</b>은 약 한 달의 추세, <b>200일선 이격도</b>는 장기 추세와의 거리입니다(+면 200일선 위).
              시가총액가중 지수(S&amp;P 500·나스닥100)와 동일가중 지수(RSP)가 엇갈리면, 지수를 움직인 것이 소수 대형주인지 다수 종목인지 구분해서 봅니다.
            </>}
          />
        </div>
        <BarChart3 size={19} />
      </div>

      <TitleWithInfo
        level={3}
        title="주가지수"
        label="추세 국면"
        info={<>추세 국면은 약세에서 과열 순서로 {CHART_PHASES.map((phase) => `${phase.name}(${phase.description})`).join(" → ")}입니다. 실제 가격은 단계를 건너뛰거나 되돌아갈 수 있습니다.</>}
      />
      <StackTable className="report-table-wrap">
        <table>
          <thead><tr><th>지수</th><th>티커</th><th>1일</th><th>20일</th><th>200일선 이격도</th><th>추세 국면</th></tr></thead>
          <tbody>{(report.indices ?? []).map((row) => (
            <tr key={`${text(row, "category")}-${text(row, "ticker")}`}>
              <td>{nameOf(text(row, "ticker"), text(row, "name"))}</td><td>{standardTicker(text(row, "ticker"))}</td><td>{pct(number(row, "return_1d"))}</td><td>{pct(number(row, "return_20d"))}</td><td>{pct(number(row, "ma200_gap"))}</td>
              <td><span className={`phase-pill ${phaseClass(text(row, "chart_phase"))}`}>{text(row, "chart_phase")}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </StackTable>

      <div className="report-structure-chart">
        <TitleWithInfo
          level={3}
          title="시장 차트"
          label="시장 차트 읽는 법"
          info={<>
            <b>왼쪽 위 · 주요 지수</b> S&amp;P 500의 최근 60거래일에 모든 지수 날짜를 맞춘 누적 등락률입니다. 값이 없는 날짜는 앞뒤 선을 연결하지 않습니다.<br />
            <b>오른쪽 위 · 섹터</b> S&amp;P 500보다 최근 한 달간 얼마나 더 오르거나 덜 올랐는지 비교합니다.<br />
            <b>왼쪽 아래 · 테마</b> 테마 ETF의 최근 한 달 성과를 S&amp;P 500과 비교합니다.<br />
            <b>오른쪽 아래 · 시장 폭</b> 종가가 50일 이동평균선 위에 있는 종목 비율입니다. 50% 점선보다 높으면 과반 종목이 상승 추세에 있습니다.{breadthAudit(report)}
          </>}
        />
        <figure className="report-dashboard-figure">
          <button type="button" className="report-dashboard-trigger" aria-label="시장 차트 확대해서 보기" aria-haspopup="dialog" onClick={onExpandChart}>
            <img
              key={report.displayDate}
              src={dashboardSrc(report)}
              alt={`${koreanDate(report.displayDate)} 미국 시장 차트`}
              width={DASHBOARD_WIDTH}
              height={DASHBOARD_HEIGHT}
              loading="lazy"
              decoding="async"
              onError={(event) => showStaticDashboard(event, report.displayDate)}
            />
            <span><Maximize2 size={14} /> 눌러서 확대</span>
          </button>
        </figure>
      </div>

      <TitleWithInfo
        level={3}
        title="위험 지표"
        label="위험 지표"
        info="채권·달러·원자재·VIX는 주식과 오르내림의 의미가 달라 색으로 좋고 나쁨을 표시하지 않습니다. ‘읽는 법’에서 방향의 뜻을 확인하세요. 주식용 차트 단계(돌파·과열 등) 대신 50·200일선 기준 가격 흐름(상승 흐름·하락 흐름·방향 혼조)만 표시하며, VIX는 가격이 아닌 변동성 지수라 흐름도 붙이지 않습니다."
      />
      <StackTable className="report-table-wrap">
        <table>
          <thead><tr><th>자산</th><th>티커</th><th>1일</th><th>20일</th><th>200일선 이격도</th><th>가격 추세</th><th>읽는 법</th></tr></thead>
          <tbody>{(report.risks ?? []).map((row) => {
            const ticker = text(row, "ticker");
            return (
              <tr key={`${text(row, "category")}-${ticker}`}>
                <td>{nameOf(ticker, text(row, "name"))}</td><td>{standardTicker(ticker)}</td><td>{pct(number(row, "return_1d"))}</td><td>{pct(number(row, "return_20d"))}</td><td>{pct(number(row, "ma200_gap"))}</td>
                <td>{NO_PHASE_TICKERS.has(ticker) ? "—" : <span className="phase-pill">{text(row, "chart_phase")}</span>}</td><td>{RISK_READING[ticker] ?? "—"}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </StackTable>

      <TitleWithInfo
        level={3}
        title={<>지수 회복 조건 <span>{metCount}/{signals.length} 충족</span></>}
        label="지수 회복 조건"
        info="네 조건이 함께 충족될수록 지수가 상승 추세로 돌아왔다고 봅니다. 하나만 충족된 반등은 지속되지 않는 경우가 많습니다."
      />
      <ul className="report-signals">
        {signals.map((signal) => (
          <li key={signal.label}><SignalIcon met={signal.met} /><span>{signal.label}</span><b>{signal.current}</b></li>
        ))}
      </ul>
    </section>
  );
}
