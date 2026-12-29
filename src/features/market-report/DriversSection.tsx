import { ExternalLink, Waves } from "lucide-react";

import { StackTable } from "../../components/ui/table";
import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { Link } from "../../app/navigation";
import { GROUP_HELP, TopicSection } from "../news/NewsSections";
import { issueTopics, topicLabel } from "../news/newsDigest";
import { useNewsDigest } from "../news/useNewsDigest";
import { TitleWithInfo } from "./InfoTip";
import { koreanDate, minusSigns, number, pct, signedChange, text } from "./reportFormat";
import { eventClock, eventLabel, rateIsSameSession } from "./summaryRules";
import { themeMoves } from "./themeMoves";

/** The report shows the strongest few; the news tab (/news) has the rest by topic. */
export const REPORT_NEWS_LIMIT = 3;

/** Display term for a rate reaction that was not judged because the yield is from another day. */
export const DATE_MISMATCH = "판정 안 함(날짜 다름)";

const RATE_SERIES: Array<[string, string]> = [
  ["DGS10", "미국 10년물 금리"],
  ["DGS2", "미국 2년물 금리"],
  ["DGS10-DGS2", "10년−2년 금리차"],
  ["BAMLH0A0HYM2", "하이일드 스프레드"],
];
const PRICE_DRIVERS: Array<[string, string]> = [
  ["UUP", "달러(UUP)"],
  ["CL=F", "WTI 원유"],
  ["GC=F", "금"],
];
const REACTION_LABELS: Record<string, string> = {
  장기금리: "금리 → 성장주·부동산",
  유가: "유가 → 에너지",
  "위험선호 확산": "투자심리 → 소형주",
};

function spreadDate(report: MarketReportBundle, fallback: string): string {
  const dates = ["DGS10", "DGS2"]
    .map((series) => text(report.macro.find((item) => text(item, "series", "") === series), "observation_date", "").slice(0, 10))
    .filter(Boolean)
    .sort();
  return dates[0] ?? fallback;
}

interface DriverRow { key: string; name: string; value: string; change: string; date: string; sameDay: boolean }

function driverRows(report: MarketReportBundle): DriverRow[] {
  const rates = RATE_SERIES.flatMap(([series, name]) => {
    const row = report.macro.find((item) => text(item, "series", "") === series);
    if (!row) return [];
    // Reports before 2026-11-30 dated the spread by the market date; it is as old as its older yield.
    const date = series === "DGS10-DGS2" ? spreadDate(report, text(row, "observation_date", "").slice(0, 10)) : text(row, "observation_date", "").slice(0, 10);
    const value = number(row, "value");
    return [{
      key: series,
      name,
      value: value === null ? "—" : `${value.toFixed(2)}${text(row, "unit", "")}`,
      change: signedChange(number(row, "change"), "%p"),
      date,
      sameDay: date === report.marketDate,
    }];
  });
  const prices = PRICE_DRIVERS.flatMap(([ticker, name]) => {
    const row = report.risks.find((item) => text(item, "ticker", "") === ticker);
    if (!row) return [];
    const close = number(row, "close");
    return [{
      key: ticker,
      name,
      value: close === null ? "—" : close.toLocaleString("en-US", { maximumFractionDigits: 2 }),
      change: pct(number(row, "return_1d")),
      date: report.marketDate,
      sameDay: true,
    }];
  });
  return [...rates, ...prices];
}

function reactionResult(row: MarketReportRow, report: MarketReportBundle): string {
  if (text(row, "driver") === "장기금리" && !rateIsSameSession(report)) return DATE_MISMATCH;
  const value = text(row, "confirmation");
  if (value !== "미확인") return value;
  return text(row, "driver") === "위험선호 확산" ? "확산 안 됨" : "반응 거의 없음";
}

/** Step 3 · 움직임 배경: same-day rates, dollar, oil and gold, how stocks reacted to them, and the news. */
export default function DriversSection({ report }: { report: MarketReportBundle }) {
  const rows = driverRows(report);
  const stale = rows.filter((row) => !row.sameDay);
  const news = (report.newsClusters?.length ? report.newsClusters : report.news).slice(0, REPORT_NEWS_LIMIT);
  const moves = themeMoves(report);
  return (
    <section className="report-section" id="drivers">
      <div className="report-section__head">
        <div>
          <TitleWithInfo
            title="움직임 배경"
            label="움직임 배경"
            info="주가와 같은 날의 금리·달러·유가·금 움직임과, 주가가 그 변화에 통상적인 방향으로 반응했는지를 봅니다. 통상 패턴: 금리가 내리면 성장주·부동산에 우호적, 유가가 오르면 에너지에 우호적, 오르는 종목이 늘면 소형주도 함께 오릅니다. 관측일이 시장일과 다른 값은 그날 주가의 원인으로 판정하지 않습니다. ‘판정 안 함(변화 작음)’은 10년물 금리 0.05%p 미만 또는 유가 1% 미만 변화, ‘반응 거의 없음’은 업종 상대수익률 ±0.1% 미만입니다."
          />
        </div>
        <Waves size={19} />
      </div>
      <StackTable className="report-table-wrap">
        <table>
          <thead><tr><th>변수</th><th>값</th><th>1일 변화</th><th>관측일</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={row.sameDay ? "" : "is-stale"}>
                <td>{row.name}</td>
                <td>{row.value}</td>
                <td>{row.change}</td>
                <td>{koreanDate(row.date)}{row.sameDay ? "" : <small> · 시장일과 다름</small>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </StackTable>
      {stale.length > 0 && (
        <p className="report-section__note">관측일이 미국장 {koreanDate(report.marketDate)}과 다른 값({stale.map((row) => row.name).join(", ")})은 그날 주가의 원인으로 판정하지 않았습니다.</p>
      )}
      {report.todayEvents.length > 0 && (
        <p className="report-section__note">
          미국장 {koreanDate(report.marketDate)} 발표(미 동부시간): {report.todayEvents.map((row) => `${eventClock(text(row, "event_time"))} ${eventLabel(text(row, "event"))}`).join(", ")}. 이 거래일 주가에 이미 반영된 발표입니다.
        </p>
      )}
      {(report.transmissions ?? []).length > 0 && (
        <>
          <h3 className="report-section__subtitle">주가 반응</h3>
          <ul className="report-reactions">
            {(report.transmissions ?? []).map((row) => (
              <li key={text(row, "driver")}>
                <span className="report-reactions__label">{REACTION_LABELS[text(row, "driver")] ?? text(row, "driver")}</span>
                <b>{reactionResult(row, report)}</b>
                <p>{minusSigns(text(row, "change"))} → {minusSigns(text(row, "observed"))}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      {moves.length > 0 && (
        <>
          <h3 className="report-section__subtitle" id="theme-moves">시장과 크게 다르게 움직인 테마</h3>
          <div className="report-news-list">
            {moves.map((move) => (
              <article key={move.theme}>
                <div><span>{move.explained ? `관련 뉴스 ${move.newsCount}건` : "원인 미확인"}</span><small>{move.summary}</small></div>
                {move.explained ? (
                  <a href={move.url} target="_blank" rel="noopener noreferrer"><strong>{move.headline}</strong><ExternalLink size={14} /></a>
                ) : (
                  <p>수집한 뉴스에 관련 기사가 없습니다. 수급이나 개별 종목 이슈일 수 있어 따로 확인이 필요합니다.</p>
                )}
              </article>
            ))}
          </div>
        </>
      )}
      <h3 className="report-section__subtitle" id="news">주요 뉴스</h3>
      {report.newsRevision?.removed.length ? <p className="report-news-note">나중에 다시 작성한 리포트라, 발행 예정 시각(한국 오전 7시 30분) 이후에 나온 뉴스 {report.newsRevision.removed.length}건은 제외했습니다.</p> : null}
      {!news.length && <p className="report-news-note">발행 예정 시각까지 수집된 관련 뉴스가 없습니다.</p>}
      <div className="report-news-list">
        {news.map((row) => (
          <article key={text(row, "url")}>
            <div><span>{topicLabel(text(row, "topic"))}</span><small>{text(row, "sources", text(row, "source"))}</small></div>
            <a href={text(row, "url", "#")} target="_blank" rel="noopener noreferrer"><strong>{text(row, "headline", text(row, "title"))}</strong><ExternalLink size={14} /></a>
            <p>{text(row, "tone")}; {text(row, "interpretation")}</p>
            {text(row, "price_confirmation", "") ? <small className="report-price-check">{minusSigns(text(row, "price_confirmation", ""))}</small> : null}
          </article>
        ))}
      </div>
      <IssueNews report={report} />
      <p className="report-news-more"><Link href="/stocks#news">섹터·테마별 뉴스 보기 →</Link></p>
    </section>
  );
}

/**
 * Market-wide issue news (rates, inflation, jobs, earnings) over the recent reports, up to the report
 * on screen; sector and theme news is in 테마 및 섹터. Dates are compared as written.
 */
function IssueNews({ report }: { report: MarketReportBundle }) {
  const { digest } = useNewsDigest();
  const topics = issueTopics(digest, report.displayDate);
  if (!topics.length) return null;
  return (
    <>
      <h3 className="report-section__subtitle" id="issue-news">시장 이슈 뉴스 흐름</h3>
      <p className="report-section__note">최근 {digest?.reports.length ?? 0}개 리포트의 뉴스 중 시장 전체 이슈만 모았습니다. {GROUP_HELP.issue}</p>
      <div className="flex flex-col gap-3">{topics.map((topic) => <TopicSection key={topic.slug} topic={topic} />)}</div>
    </>
  );
}
