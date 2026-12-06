import { useEffect, useState } from "react";
import { Layers } from "lucide-react";

import { loadPortfolioReport, loadPortfolioReportIndex, type PortfolioReportPayload } from "../../api/portfolioReport";
import { Link } from "../../app/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert, Badge } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { koreanDate, pct } from "../market-report/reportFormat";
import { i1Signal, previousReportDate } from "./i1Signal";
import { isUnclassified, sectorText, UNCLASSIFIED_HELP, UNCLASSIFIED_SECTOR } from "../portfolio-report/strategyLabels";

export interface I1Reports { current: PortfolioReportPayload | null; previous: PortfolioReportPayload | null; error: string }

/**
 * The I1 report and the one before it: the latest, or for a dated trading report the I1 report of
 * exactly that Korean report date (no fallback to another date). A failure only hides this card.
 */
export function useI1Reports(date?: string): I1Reports {
  const [state, setState] = useState<I1Reports>({ current: null, previous: null, error: "" });
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const index = await loadPortfolioReportIndex();
        if (date && !index.reports.some((item) => item.reportDate === date)) throw new Error(`${date} 보고일의 I1 리포트가 없습니다.`);
        const current = await loadPortfolioReport(date ?? "latest", index.releaseId);
        const before = previousReportDate(index.reports, current.report_date_kst);
        const previous = before ? await loadPortfolioReport(before, index.releaseId).catch(() => null) : null;
        if (active) setState({ current, previous, error: "" });
      } catch (reason) {
        if (active) setState({ current: null, previous: null, error: reason instanceof Error ? reason.message : "I1 리포트를 불러오지 못했습니다." });
      }
    })();
    return () => { active = false; };
  }, [date]);
  return state;
}

const share = (value: number) => `${(value * 100).toFixed(1)}%`;

/** ② 매매 리포트 · I1 신호: target holdings, changes since the previous I1 report, next candidates. */
export default function I1SignalCard({ reports }: { reports: I1Reports }) {
  if (reports.error) return <Alert role="status">I1 신호를 불러오지 못했습니다: {reports.error}</Alert>;
  if (!reports.current) return null;
  const signal = i1Signal(reports.current, reports.previous);
  const changes = signal.hasPrevious
    ? [signal.added.length ? `편입 ${signal.added.join(", ")}` : "", signal.removed.length ? `편출 ${signal.removed.join(", ")}` : ""].filter(Boolean).join(" · ") || "직전 I1 리포트와 구성 같음"
    : "직전 I1 리포트 없음";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Layers className="size-4 text-primary" />I1 신호</CardTitle>
        <CardDescription>
          {koreanDate(signal.reportDate)} I1 리포트(미국장 {koreanDate(signal.signalDate)} 기준, 실행 예정 {koreanDate(signal.executionDate)}). 규칙은 I1 그대로이며 운용 기록은 <Link href="/portfolio-report">매매법 모의투자</Link>에서 봅니다.
        </CardDescription>
      </CardHeader>
      {signal.stalePreview && <Alert variant="warning" className="mb-3">최신 시장 자료가 반영되기 전의 미리보기입니다.</Alert>}
      <p className="m-0 mb-3 text-sm">
        <Badge variant="primary" className="mr-2">{changes}</Badge>
        I1 시장 판단 {signal.marketState}{signal.ivvVs200 !== null ? ` · IVV 200일선 대비 ${pct(signal.ivvVs200)}` : ""} · 점검 주기 {signal.reviewFrequency}
      </p>
      <Table minWidth={560}>
        <THead><Tr><Th>목표 구성</Th><Th>섹터</Th><Th>순위</Th><Th>비중</Th></Tr></THead>
        <TBody>
          {signal.holdings.map((item) => (
            <Tr key={item.ticker}>
              <Td><strong>{item.ticker}</strong>{signal.added.includes(item.ticker) && <Badge variant="buy" className="ml-1">신규</Badge>}<small className="block text-xs text-muted-foreground">{item.name}</small></Td>
              <Td title={isUnclassified(item.sector) ? UNCLASSIFIED_HELP : undefined}>{item.ticker === "IVV" ? "시장 ETF(코어)" : sectorText(item.sector)}</Td>
              <Td>{item.rank ?? "—"}</Td>
              <Td className="tabular-nums">{share(item.weight)}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
      {signal.holdings.some((item) => isUnclassified(item.sector)) && <p className="m-0 mt-2 text-xs text-muted-foreground">{UNCLASSIFIED_SECTOR}: {UNCLASSIFIED_HELP}</p>}
      {signal.candidates.length > 0 && (
        <p className="m-0 mt-3 text-sm text-muted-foreground">다음 순위 후보: {signal.candidates.map((item) => `${item.rank}위 ${item.ticker}`).join(", ")}</p>
      )}
    </Card>
  );
}
