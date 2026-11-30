import { CircleCheck, CircleDashed, CircleMinus, Compass } from "lucide-react";

import type { MarketReportBundle } from "../../api/marketReports";
import { candidates, evidence, posture, rotation, turnSignals, type Signal } from "./outlookRules";

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));

function SignalIcon({ met }: { met: Signal["met"] }) {
  if (met === null) return <CircleMinus size={16} aria-label="자료 없음" />;
  return met ? <CircleCheck size={16} aria-label="충족" className="is-met" /> : <CircleDashed size={16} aria-label="미충족" />;
}

const gapText = (gap: number | null) => (gap === null ? "—" : `${gap > 0 ? "+" : gap < 0 ? "−" : ""}${Math.abs(gap * 100).toFixed(1)}%`);

/** 오늘의 판단: response principle, the reasons, the rotation, candidates and turn signals. */
export default function ReportOutlook({ report }: { report: MarketReportBundle }) {
  const state = text(report.summary.state.state);
  const risk = text(report.summary.state.risk_level);
  const reasons = evidence(report);
  const flow = rotation(report.sectors);
  const signals = turnSignals(report);
  const metCount = signals.filter((signal) => signal.met).length;
  const watch = candidates(report);
  return (
    <section className="report-outlook" id="outlook" aria-labelledby="report-outlook-title">
      <div className="report-section-label"><Compass size={16} /><span>판단</span></div>
      <h2 id="report-outlook-title">오늘의 판단</h2>
      <p className="report-outlook__posture"><strong>{state || "국면 자료 없음"}{risk && ` · 위험 ${risk}`}</strong> {posture(state, risk)}</p>

      <div className="report-outlook__grid">
        <div>
          <h3>판단 근거</h3>
          <dl className="report-outlook__evidence">
            {reasons.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
          </dl>
          {flow && <>
            <h3>업종 순환</h3>
            <p><strong>{flow.verdict}</strong> — {flow.detail}</p>
          </>}
        </div>
        <div>
          <h3>전환 신호 점검 <span>{metCount}/{signals.length} 충족</span></h3>
          <ul className="report-outlook__signals">
            {signals.map((signal) => (
              <li key={signal.label}><SignalIcon met={signal.met} /><span>{signal.label}</span><b>{signal.current}</b></li>
            ))}
          </ul>
          <p className="report-section-help">네 조건이 함께 충족될수록 시장이 상승 추세로 돌아왔다고 봅니다. 하나만 충족된 반등은 지속되지 않는 경우가 많습니다.</p>
        </div>
      </div>

      <h3>관찰 후보 · 상대강도 상위 3개 섹터와 상위 3개 테마의 대장주</h3>
      {watch.length ? (
        <div className="report-table-wrap"><table>
          <thead><tr><th>섹터·테마</th><th>대장주</th><th>추세 국면</th><th>20일선 이격도</th><th>점검 기준</th></tr></thead>
          <tbody>{watch.map((row) => (
            <tr key={row.key}><td>{row.group}</td><td><strong>{row.leader}</strong></td><td>{row.phase}</td><td>{gapText(row.ma20Gap)}</td><td>{row.riskNote}</td></tr>
          ))}</tbody>
        </table></div>
      ) : <p>상위 3개 섹터와 상위 3개 테마에서 대장주 조건(20일 수익률 플러스, 하락 추세 아님)을 충족한 종목이 없습니다.</p>}
      <p className="report-section-help">섹터 순위는 11개 섹터끼리, 테마 순위는 8개 테마끼리 매긴 것이라 &lsquo;섹터 1위&rsquo;와 &lsquo;테마 1위&rsquo;는 서로 비교하는 순위가 아닙니다. 20일선 이격도가 크면 단기 과열, 마이너스로 돌아서면 단기 추세 이탈로 봅니다. 이 표는 관찰 목록이며 매수·매도 추천이 아닙니다.</p>
    </section>
  );
}
