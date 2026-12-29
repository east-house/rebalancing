import { CalendarCheck } from "lucide-react";

import { StackTable } from "../../components/ui/table";
import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { TitleWithInfo } from "./InfoTip";
import { NAMES } from "./MarketStructureSection";
import { koreanDate, number, pct, text } from "./reportFormat";

const direction = (value: number | null) => (value === null || value === 0 ? "is-flat" : value > 0 ? "is-up" : "is-down");

function Move({ value }: { value: number | null }) {
  return <span className={`directional-change ${direction(value)}`}>{pct(value)}</span>;
}

const byDayMove = (rows: MarketReportRow[]) =>
  [...rows].sort((a, b) => (number(b, "return_1d") ?? -Infinity) - (number(a, "return_1d") ?? -Infinity));

/** Step 2 · 전일 시장: what the session did — indices, volatility and every sector's same-day move. */
export default function DaySection({ report }: { report: MarketReportBundle }) {
  const vix = report.risks.find((row) => text(row, "ticker", "") === "^VIX");
  const rows = vix ? [...report.indices, vix] : report.indices;
  const sectors = byDayMove(report.sectors);
  return (
    <section className="report-section" id="day">
      <div className="report-section__head">
        <div>
          <TitleWithInfo
            title="전일 시장"
            label="전일 시장"
            info="해당 미국 거래일의 종가 기준 하루 움직임입니다. 업종은 하루 수익률 순서이며, 아래 ‘주도 업종’의 순위(5·20·60일 상대강도)와 기준이 다릅니다. 오른 종목 비율은 업종 안에서 하루 동안 오른 종목의 비율입니다."
          />
        </div>
        <CalendarCheck size={19} />
      </div>
      <p className="report-section__note">미국장 {koreanDate(report.marketDate)} 종가 기준</p>
      <div className="report-two-column report-two-column--inner">
        <StackTable className="report-table-wrap">
          <table>
            <thead><tr><th>지수</th><th>종가</th><th>1일</th><th>5일</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={text(row, "ticker", text(row, "name"))}>
                  <td>{NAMES[text(row, "ticker", "")] ?? text(row, "name")}</td>
                  <td>{number(row, "close")?.toLocaleString("en-US", { maximumFractionDigits: 2 }) ?? "—"}</td>
                  <td><Move value={number(row, "return_1d")} /></td>
                  <td><Move value={number(row, "return_5d")} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </StackTable>
        <StackTable className="report-table-wrap">
          <table>
            <thead><tr><th>업종</th><th>1일</th><th>S&amp;P 500 대비</th><th>오른 종목</th></tr></thead>
            <tbody>
              {sectors.map((row) => {
                const breadth = number(row, "positive_1d_breadth");
                return (
                  <tr key={text(row, "sector")}>
                    <td>{text(row, "sector_display", text(row, "sector")).split(" (")[0]}</td>
                    <td><Move value={number(row, "return_1d")} /></td>
                    <td><Move value={number(row, "relative_1d")} /></td>
                    <td>{breadth === null ? "—" : `${Math.round(breadth * 100)}%`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </StackTable>
      </div>
    </section>
  );
}
