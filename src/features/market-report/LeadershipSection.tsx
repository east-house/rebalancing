import { TrendingUp } from "lucide-react";

import { StackTable } from "../../components/ui/table";
import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { TitleWithInfo } from "./InfoTip";
import { candidates, rotation } from "./outlookRules";
import { fixed, number, pct, text } from "./reportFormat";
import { linkVerdict, themeLinks, type ThemeStrength } from "./themeLinks";

/** B-6: a leader that is not itself in a rising phase (pipeline leader_strength "약함"). */
function WeakLeader({ row }: { row: MarketReportRow }) {
  return text(row, "leader_strength", "") === "약함"
    ? <i className="phase-pill is-caution" title="상승 단계가 아닌 종목이 대장주로 뽑혔습니다. 그룹의 상승을 이끄는 힘이 약할 수 있습니다.">약한 대장주</i>
    : null;
}

/** B-2: a theme basket too small to rank reliably (pipeline basket_reliability "낮음"). */
function SmallBasket({ row }: { row: MarketReportRow }) {
  return text(row, "basket_reliability", "") === "낮음"
    ? <i className="phase-pill is-caution" title="구성 종목이 적어 한두 종목의 움직임에 순위가 크게 흔들립니다.">구성 {fixed(number(row, "members_available"), 0)}종목 · 신뢰도 낮음</i>
    : null;
}

const STRENGTH_CLASS: Record<ThemeStrength, string> = {
  "섹터도 상위권": "is-positive",
  "섹터 중위권": "",
  "섹터 하위권": "is-caution",
  "섹터 자료 없음": "",
};

const gapText = (gap: number | null) => (gap === null ? "—" : `${gap > 0 ? "+" : gap < 0 ? "−" : ""}${Math.abs(gap * 100).toFixed(1)}%`);

function rankMove(value: number | null): string {
  if (value === null || value === 0) return "";
  return value > 0 ? `▲${value}` : `▼${Math.abs(value)}`;
}

/** Step 4 · 주도 업종: rotation, then sectors, then themes checked against their sectors, then the leaders to watch. */
export default function LeadershipSection({ report }: { report: MarketReportBundle }) {
  const flow = rotation(report.sectors, number(report.summary.state, "breadth_above_ma50"));
  const allThemes = new Map(themeLinks(report, Infinity).map((link) => [link.theme, link]));
  const topLinks = themeLinks(report);
  const verdict = linkVerdict(topLinks);
  const watch = candidates(report);
  return (
    <section className="report-section" id="leadership">
      <div className="report-section__head">
        <div>
          <TitleWithInfo
            title="주도 업종과 대장주"
            label="주도 업종 읽는 법"
            info="섹터는 시장을 겹치지 않게 나눈 11개 업종이고, 테마는 섹터 안의 5~10개 종목 묶음입니다. 그래서 섹터로 돈이 가는 방향을 먼저 보고, 테마는 그 흐름이 어떤 이야기에서 나오는지 확인하는 데 씁니다. 대장주도 섹터에서만 고릅니다."
          />
        </div>
        <TrendingUp size={19} />
      </div>

      {flow && (
        <div className="report-leadership-verdict">
          <h3>업종 순환</h3>
          <p><strong>{flow.verdict}</strong></p>
          <p>{flow.detail}</p>
        </div>
      )}

      <div className="report-two-column report-two-column--inner">
        <div id="sectors">
          <TitleWithInfo
            level={3}
            title="섹터 순위"
            label="섹터 상대강도 점수"
            info="상대강도(RS) 점수는 섹터에 속한 S&P 500 종목들의 평균 수익률을 S&P 500과 5·20·60일 기간으로 비교하고, 50일선 위 종목 비율을 더해 11개 섹터끼리 0~100 백분위로 매긴 값입니다. ▲▼는 전일 대비 순위 변화입니다."
          />
          <div className="report-rank-list">{report.sectors.map((row) => (
            <article key={text(row, "sector")}>
              <b>{fixed(number(row, "rank"), 0)}</b>
              <div><strong>{text(row, "sector_display", text(row, "sector"))} <small>{rankMove(number(row, "rank_change_1d"))}</small></strong><span>{text(row, "leader")} <WeakLeader row={row} /></span></div>
              <div className="rank-metric"><strong>{fixed(number(row, "sector_score"), 1)}</strong><span>20일 상대 {pct(number(row, "relative_20d"))}</span></div>
            </article>
          ))}</div>
        </div>
        <div id="themes">
          <TitleWithInfo
            level={3}
            title="테마 순위"
            label="테마 상대강도 점수"
            info="상대강도(RS) 점수는 테마 ETF의 수익률을 S&P 500과 5·20·60일 기간으로 비교하고, 테마 대표 종목(5~10개) 중 50일선 위 종목 비율을 더해 8개 테마끼리 0~100 백분위로 매긴 값입니다. 테마는 한두 종목에 순위가 크게 움직이므로, 구성 종목의 1/3 이상이 속한 ‘관련 섹터’의 오늘 순위로 확인합니다. 관련 섹터가 상위 3위 안이면 ‘섹터도 상위권’, 하위 3위면 ‘섹터 하위권’(소수 종목 중심의 움직임)입니다."
          />
          <div className="report-rank-list">{report.themes.map((row) => {
            const link = allThemes.get(text(row, "theme"));
            const sectors = link?.sectors.map((sector) => (sector.rank === null ? sector.name : `${sector.name} ${sector.rank}위`)).join(" · ");
            return (
              <article key={text(row, "theme")}>
                <b>{fixed(number(row, "rank"), 0)}</b>
                <div>
                  <strong>{text(row, "theme")} <small>{text(row, "proxy")} {rankMove(number(row, "rank_change_1d"))}</small> <SmallBasket row={row} /></strong>
                  <span>{text(row, "leader")}{link?.sharedWith ? ` · ${link.sharedWith} 대장주와 동일` : ""} <WeakLeader row={row} /></span>
                  {link && sectors && <span className="rank-sector">관련 섹터 {sectors} <i className={`phase-pill ${STRENGTH_CLASS[link.strength]}`}>{link.strength}</i></span>}
                </div>
                <div className="rank-metric"><strong>{fixed(number(row, "theme_score"), 1)}</strong><span>20일 상대 {pct(number(row, "relative_20d"))}</span></div>
              </article>
            );
          })}</div>
        </div>
      </div>

      {verdict && (
        <div className="report-leadership-verdict">
          <h3>섹터·테마 연결</h3>
          <p><strong>{verdict.lead}</strong></p>
          <ul>{verdict.points.map((point) => <li key={point}>{point}</li>)}</ul>
        </div>
      )}

      <TitleWithInfo
        level={3}
        title="관찰 후보 대장주"
        label="관찰 후보"
        info="상대강도 상위 3개 섹터의 대장주입니다. 대장주는 섹터에서만 고릅니다. 테마에서 따로 고르면 같은 종목이나 같은 흐름이 두 번 잡히기 때문에, 테마는 ‘연결된 테마’ 칸에 근거로만 붙입니다. 20일선 이격도가 크면 단기 과열, 마이너스로 돌아서면 단기 추세 이탈로 봅니다."
      />
      {watch.length ? (
        <StackTable className="report-table-wrap"><table>
          <thead><tr><th>섹터</th><th>대장주</th><th>연결된 테마</th><th>추세 국면</th><th>20일선 이격도</th><th>점검 기준</th></tr></thead>
          <tbody>{watch.map((row) => (
            <tr key={row.key}><td>{row.group}</td><td><strong>{row.leader}</strong></td><td>{row.themes.join(", ") || "—"}</td><td>{row.phase}</td><td>{gapText(row.ma20Gap)}</td><td>{row.riskNote}</td></tr>
          ))}</tbody>
        </table></StackTable>
      ) : <p className="report-section__note">상위 3개 섹터에서 대장주 조건(20일 수익률 플러스, 하락 추세 아님)을 충족한 종목이 없습니다.</p>}
      <p className="report-section__note">관찰 목록이며 매수·매도 추천이 아닙니다.</p>
    </section>
  );
}
