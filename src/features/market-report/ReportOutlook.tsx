import type { MarketReportBundle } from "../../api/marketReports";
import { number, phaseClass, text } from "./reportFormat";
import { reportSummary } from "./summaryRules";

/** Scope tags at the start of a response line ("지수: …"). */
const SCOPE = /^(지수|종목|물가|일정): /;

/**
 * Step 1 · 핵심 요약: one line per section, each with that section's numbers and a link down to it,
 * then the response principles. Reading this block alone should be enough; the sections below are detail.
 */
export default function ReportOutlook({ report }: { report: MarketReportBundle }) {
  const state = report.summary.state;
  const phase = text(state, "state", "");
  const risk = text(state, "risk_level", "");
  const breadth = number(state, "breadth_above_ma50");
  const summary = reportSummary(report);
  return (
    <section className="report-outlook" id="outlook" aria-labelledby="report-outlook-title">
      <h2 id="report-outlook-title">핵심 요약</h2>
      <ul className="report-outlook__badges" aria-label="판정 요약">
        {phase && <li><span>지수</span><b className={`phase-pill ${phaseClass(phase)}`}>{phase}</b></li>}
        {breadth !== null && <li><span>50일선 위 종목</span><b>{(breadth * 100).toFixed(1)}%</b></li>}
        {risk && <li><span>위험</span><b>{risk}</b></li>}
      </ul>
      <p className="report-outlook__headline"><strong>{summary.headline}</strong></p>
      <dl className="report-summary">
        {summary.points.map((point) => (
          <div key={point.label}>
            <dt>{point.label}</dt>
            <dd><span>{point.text}</span> <a href={point.href}>자세히</a></dd>
          </div>
        ))}
      </dl>
      <div className="report-outlook__block">
        <h3 className="report-outlook__block-title">대응 원칙</h3>
        <ul className="report-outlook__actions">
          {summary.actions.map((line) => {
            const scope = SCOPE.exec(line)?.[1] ?? "";
            const body = scope ? line.slice(scope.length + 2) : line;
            return <li key={line} className={scope ? "has-tag" : ""}>{scope && <span className="report-outlook__tag">{scope === "지수" || scope === "종목" ? `${scope} 기준` : scope}</span>}<p>{body}</p></li>;
          })}
        </ul>
      </div>
      <p className="report-outlook__disclaimer">규칙에 따라 자동 작성된 요약이며 매수·매도 추천이 아닙니다.</p>
    </section>
  );
}
