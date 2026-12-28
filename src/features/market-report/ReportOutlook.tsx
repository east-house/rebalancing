import type { MarketReportBundle } from "../../api/marketReports";
import { Link } from "../../app/navigation";
import { number, phaseClass, text } from "./reportFormat";
import { reportSummary } from "./summaryRules";

/**
 * Step 1 · 핵심 요약: one line per section, each with that section's numbers and a link down to it,
 * then a pointer to the trading report, which holds the response principles. Reading this block alone
 * should be enough to know the market's state; the sections below are detail.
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
      <p className="report-outlook__trading">
        이 시장에서 스윙 4국면 규칙이 무엇을 사고 모의계좌가 어떻게 운용되는지는 <Link href="/trading">매매 리포트</Link>에서 봅니다.
      </p>
      <p className="report-outlook__disclaimer">정해진 규칙과 리포트 수치로 정리한 요약이며 매수·매도 추천이 아닙니다.</p>
    </section>
  );
}
