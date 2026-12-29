import type { MarketReportBundle } from "../../api/marketReports";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import WeatherIcon from "../../components/WeatherIcon";
import { pct } from "../market-report/reportFormat";
import { rowText } from "../market-report/rowValues";
import { weatherOf } from "../scene/terrain";
import type { LongTermState } from "./useLongTermState";

interface Verdict { name: string; value: string; note?: string; basis: string; date?: string }

/** The site's three market readings side by side, each with what it measures. Values come from the reports unchanged. */
export function marketVerdicts(report: MarketReportBundle | null, longTerm: LongTermState | null): Verdict[] {
  const phase = report?.marketPhase;
  return [
    { name: "오늘 시장", value: report ? rowText(report.summary.state, "state") : "자료 없음", basis: "최근 종가의 지수 추세와 50일선 위 종목 비율", date: report?.marketDate },
    {
      name: "스윙", value: phase?.phase ?? "자료 없음",
      note: phase && phase.rawPhase !== phase.phase ? `당일 판정은 ${phase.rawPhase}` : undefined,
      basis: phase ? `4국면 · 같은 판정이 ${phase.confirmSessions}거래일 이어져야 바뀜` : "4국면", date: phase?.marketDate,
    },
    {
      name: "장기", value: longTerm?.state ?? "자료 없음",
      note: longTerm?.ivvVs200 != null ? `200일선 대비 ${pct(longTerm.ivvVs200)}` : undefined,
      basis: "S&P 500 ETF와 200일선 비교 · ±1% 안은 경계", date: longTerm?.marketDate,
    },
  ];
}

export default function MarketVerdicts({ report, longTerm, loading = false }: { report: MarketReportBundle | null; longTerm: LongTermState | null; loading?: boolean }) {
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>기간별 시장 판정</CardTitle>
        <CardDescription>보는 기간과 기준이 달라 세 판정이 서로 다를 수 있습니다.</CardDescription>
      </CardHeader>
      <dl className="m-0 grid flex-1 grid-cols-1 gap-3 md:grid-cols-3">
        {marketVerdicts(report, longTerm).map((row) => (
          <div key={row.name} className="relative flex min-h-28 flex-col gap-1 rounded-md bg-muted px-3 py-3">
            <dt className="text-sm font-semibold text-muted-foreground">{row.name}</dt>
            {row.value !== "자료 없음" && <WeatherIcon weather={weatherOf(row.value)} className="absolute top-3 right-3 h-9 w-11" />}
            <dd className="m-0 pr-12 text-lg font-bold">{loading && row.value === "자료 없음" ? "확인 중" : row.value}</dd>
            {row.note && <dd className="m-0 text-xs text-subtle-foreground tabular-nums">{row.note}</dd>}
            <dd className="m-0 text-xs text-muted-foreground">{row.basis}{row.date && <> · <span className="whitespace-nowrap">미국장 {row.date}</span></>}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
