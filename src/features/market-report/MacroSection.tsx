import { Activity } from "lucide-react";

import type { MarketReportBundle } from "../../api/marketReports";
import { TitleWithInfo } from "./InfoTip";
import { axisEvidence, axisName } from "./macroAxes";
import { minusSigns, text } from "./reportFormat";

function toneClass(tone: string): string {
  if (tone.includes("positive") || tone.includes("완화") || tone.includes("선호")) return "is-positive";
  if (tone.includes("caution") || tone.includes("둔화") || tone.includes("위험")) return "is-caution";
  return "";
}

/**
 * 경제 배경: the slow-moving backdrop — one card per axis with its state and the numbers it is judged on.
 * Same-day moves and the market's reaction to them are in 움직임 배경, not here.
 */
export default function MacroSection({ report }: { report: MarketReportBundle }) {
  const axes = report.macroAxes ?? [];
  if (!axes.length) return null;
  return (
    <section className="report-section" id="macro-axes">
      <div className="report-section__head">
        <div>
          <TitleWithInfo
            title="경제 배경"
            label="경제 배경"
            info="경기, 물가, 금리·달러, 투자심리 네 가지의 큰 흐름입니다. 경기·물가는 월간 지표라 발표 시차가 있어 하루 주가의 원인으로 읽지 않습니다. 경기가 개선되면 경기민감 업종과 소형주가, 물가가 다시 오르면 2년물 금리와 달러가, 금리·달러가 내리면 성장주와 부동산이 함께 움직이는지 아래 섹션에서 확인하세요."
          />
        </div>
        <Activity size={19} />
      </div>
      <div className="report-axis-grid">
        {axes.map((row) => (
          <article className={toneClass(text(row, "tone"))} key={text(row, "axis")}>
            <div><span>{axisName(text(row, "axis"))}</span><strong>{text(row, "status")}</strong></div>
            <p><em>근거</em>{minusSigns(axisEvidence(row, report))}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
