import { useEffect, useMemo } from "react";
import { Star } from "lucide-react";

import { Link } from "../../app/navigation";
import { robotsContent } from "../../app/routes";
import AdSlot from "../../components/AdSlot";
import AppShell, { PageHeader } from "../../components/AppShell";
import StocksSidebar from "./StocksSidebar";
import { Button } from "../../components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert, Badge } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { fixed, signedPct, toneClass } from "../../lib/format";
import { cn } from "../../lib/utils";
import { indexDecision } from "./indexPolicy";
import type { InstrumentRecord, SiteSnapshot } from "./siteSnapshot";
import { CloseTrend, SelectionStrip } from "./StockCharts";
import { KIND_LABEL, SnapshotNote } from "./StocksPage";
import { useSiteSnapshot } from "./useSiteSnapshot";
import { toggleWatch, useWatchlist } from "./watchlist";

/** One-paragraph plain-language summary; also used by the prerender script. */
export function instrumentSummary(item: InstrumentRecord, snapshot: Pick<SiteSnapshot, "reports">): string {
  const total = snapshot.reports.length;
  const name = item.name && item.name !== item.ticker ? `${item.name}(${item.ticker})` : item.ticker;
  if (item.leaderships.length) {
    const latest = item.leaderships[0];
    const groups = [...new Set(item.leaderships.map((entry) => entry.group))];
    return `${name}는 최근 ${total}개 시장 리포트 중 ${item.leaderships.length}번 ${groups.join(", ")}의 대장주로 선정되었습니다. 가장 최근 선정은 ${latest.date} 보고일(미국장 ${latest.marketDate} 기준)이며, 당시 차트 단계는 '${latest.phase}', 20일 수익률은 ${signedPct(latest.return20d)}였습니다.`;
  }
  const latest = item.quotes[0];
  if (latest) return `${name}는 시장 리포트의 ${item.category || KIND_LABEL[item.kind]} 표에서 매일 추적하는 자산입니다. ${latest.date} 보고일(미국장 ${latest.marketDate} 기준) 종가는 ${fixed(latest.close)}, 20일 수익률은 ${signedPct(latest.return20d)}, 차트 단계는 '${latest.phase}'입니다.`;
  if (item.proxyFor?.length) return `${name}는 리포트에서 ${item.proxyFor.join(", ")} 테마의 기준 ETF로 쓰입니다.`;
  return `${name}의 리포트 기록입니다.`;
}

export default function StockPage({ ticker }: { ticker: string }) {
  const { snapshot, error } = useSiteSnapshot();
  const watchlist = useWatchlist();
  const item = useMemo(() => snapshot?.instruments.find((entry) => entry.ticker === ticker), [snapshot, ticker]);
  const watched = watchlist.includes(ticker);
  const indexable = item && snapshot ? indexDecision(item, snapshot).indexable : null;
  // The search-exposure filter decides robots for ticker pages (RootApp leaves them to this page).
  useEffect(() => {
    if (indexable === null) return;
    document.querySelector('meta[name="robots"]')?.setAttribute("content", robotsContent(!indexable));
  }, [indexable]);
  const context = useMemo(() => {
    const latest = item?.leaderships[0];
    if (!latest || !snapshot) return null;
    const group = snapshot.groups.find((entry) => entry.kind === latest.scope && entry.slug === latest.slug);
    return group ? { group, entry: group.history[0] } : null;
  }, [item, snapshot]);
  const groupLinks = useMemo(() => {
    if (!item) return [];
    const seen = new Map<string, { href: string; label: string }>();
    for (const entry of item.leaderships) seen.set(`${entry.scope}:${entry.slug}`, { href: `/${entry.scope === "sector" ? "sectors" : "themes"}/${encodeURIComponent(entry.slug)}`, label: entry.group });
    for (const theme of item.proxyFor ?? []) {
      const group = snapshot?.groups.find((g) => g.kind === "theme" && g.name === theme);
      if (group) seen.set(`theme:${group.slug}`, { href: `/themes/${encodeURIComponent(group.slug)}`, label: `${theme} (기준 ETF)` });
    }
    return [...seen.values()];
  }, [item, snapshot]);

  return (
    <AppShell current="themes" footerNote="종목별 리포트 기록" sidebar={<StocksSidebar />}>
      <PageHeader eyebrow={<Link href="/stocks" className="no-underline">테마 및 섹터 · 종목</Link>}
        title={item ? `${item.name && item.name !== item.ticker ? `${item.name} ` : ""}(${ticker})` : ticker}
        description={item && snapshot ? instrumentSummary(item, snapshot) : undefined}
        actions={item && <Button variant={watched ? "default" : "outline"} aria-pressed={watched} onClick={() => toggleWatch(ticker)}><Star className={cn(watched && "fill-current")} /> {watched ? "관심 종목 해제" : "관심 종목 추가"}</Button>} />
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      {!snapshot && !error && <p role="status" className="m-0 text-sm text-muted-foreground">종목 자료를 불러오는 중입니다.</p>}
      {snapshot && !item && <Alert variant="warning">최근 리포트에 {ticker} 기록이 없습니다. <Link href="/stocks">종목 목록</Link>에서 다른 종목을 찾아보세요.</Alert>}
      {snapshot && item && <>
        <div className="flex flex-wrap items-center gap-2"><Badge>{KIND_LABEL[item.kind]}</Badge>{item.category && <Badge>{item.category}</Badge>}
          {groupLinks.map((link) => <Link key={link.href} href={link.href} className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary no-underline">{link.label}</Link>)}</div>
        <SnapshotNote date={snapshot.latestReportDate} count={snapshot.reports.length} />

        {item.leaderships.length > 0 && <Card>
          <CardHeader><CardTitle>대장주 선정 추이</CardTitle><CardDescription>최근 {snapshot.reports.length}개 시장 리포트 중 대장주로 선정된 날입니다. 선정이 이어지면 해당 그룹 안에서 강세가 유지되고 있다는 뜻입니다.</CardDescription></CardHeader>
          <SelectionStrip reports={snapshot.reports} leaderships={item.leaderships} />
        </Card>}

        {context?.entry && <Card>
          <CardHeader><CardTitle>{context.group.name} {context.group.kind === "sector" ? "섹터" : "테마"}의 현재 위치</CardTitle><CardDescription>가장 최근 선정된 그룹의 {context.entry.date} 리포트 기준 상태입니다.</CardDescription></CardHeader>
          <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="flex flex-col gap-0.5"><dt className="text-xs text-muted-foreground">순위</dt><dd className="m-0 text-lg font-bold">{context.entry.rank ?? "—"}위</dd></div>
            <div className="flex flex-col gap-0.5"><dt className="text-xs text-muted-foreground">점수</dt><dd className="m-0 text-lg font-bold">{fixed(context.entry.score, 1)}</dd></div>
            <div className="flex flex-col gap-0.5"><dt className="text-xs text-muted-foreground">20일 수익률</dt><dd className={cn("m-0 text-lg font-bold", toneClass(context.entry.return20d))}>{signedPct(context.entry.return20d)}</dd></div>
            <div className="flex flex-col gap-0.5"><dt className="text-xs text-muted-foreground">흐름</dt><dd className="m-0 text-lg font-bold">{context.entry.quality || "—"}</dd></div>
          </dl>
          <p className="m-0 mt-3 text-sm text-subtle-foreground">현재 대장주는 {context.entry.leaderTicker && context.entry.leaderTicker !== item.ticker ? <Link href={`/stocks/${encodeURIComponent(context.entry.leaderTicker)}`}>{context.entry.leader}</Link> : context.entry.leader || "—"}입니다. <Link href={`/${context.group.kind === "sector" ? "sectors" : "themes"}/${encodeURIComponent(context.group.slug)}`}>{context.group.name} 날짜별 순위 보기</Link> · <Link href="/guide/sector-theme-strength">점수 읽는 법</Link></p>
        </Card>}

        {item.leaderships.length > 0 && <Card>
          <CardHeader><CardTitle>선정일별 지표</CardTitle><CardDescription>섹터·테마 안에서 20일·60일 수익률, 거래량, 52주 범위 위치가 가장 강해 선정된 날의 지표입니다.</CardDescription></CardHeader>
          <Table minWidth={860}>
            <THead><Tr><Th>보고일</Th><Th>미국장 기준일</Th><Th>구분</Th><Th className="text-right">모멘텀 점수</Th><Th className="text-right">1일</Th><Th className="text-right">20일</Th><Th className="text-right">60일</Th><Th className="text-right">RSI</Th><Th className="text-right">거래량 비율</Th><Th>추세 국면</Th><Th>리스크 요인</Th></Tr></THead>
            <TBody>{item.leaderships.map((entry) => <Tr key={`${entry.date}-${entry.scope}-${entry.slug}`}>
              <Td><Link href={`/market/${entry.date}`}>{entry.date}</Link></Td><Td>{entry.marketDate}</Td>
              <Td><Link href={`/${entry.scope === "sector" ? "sectors" : "themes"}/${encodeURIComponent(entry.slug)}`}>{entry.group}</Link></Td>
              <Td className="text-right">{fixed(entry.score === null ? null : entry.score * 100, 1)}</Td>
              <Td className={`text-right ${toneClass(entry.return1d)}`}>{signedPct(entry.return1d)}</Td>
              <Td className={`text-right ${toneClass(entry.return20d)}`}>{signedPct(entry.return20d)}</Td><Td className={`text-right ${toneClass(entry.return60d)}`}>{signedPct(entry.return60d)}</Td>
              <Td className="text-right">{fixed(entry.rsi14, 0)}</Td><Td className="text-right">{fixed(entry.volumeRatio, 2)}</Td><Td>{entry.phase}</Td><Td>{entry.riskNote}</Td>
            </Tr>)}</TBody>
          </Table>
        </Card>}

        {item.quotes.length > 0 && <Card>
          <CardHeader><CardTitle>종가와 추세 기록</CardTitle><CardDescription>리포트의 지수·위험자산 표에 실린 값입니다.</CardDescription></CardHeader>
          <CloseTrend quotes={item.quotes} />
          <Table minWidth={760}>
            <THead><Tr><Th>보고일</Th><Th>미국장 기준일</Th><Th className="text-right">종가</Th><Th className="text-right">1일</Th><Th className="text-right">20일</Th><Th className="text-right">60일</Th><Th className="text-right">200일선 이격도</Th><Th>추세 국면</Th></Tr></THead>
            <TBody>{item.quotes.map((entry) => <Tr key={entry.date}>
              <Td><Link href={`/market/${entry.date}`}>{entry.date}</Link></Td><Td>{entry.marketDate}</Td><Td className="text-right">{fixed(entry.close)}</Td>
              <Td className={`text-right ${toneClass(entry.return1d)}`}>{signedPct(entry.return1d)}</Td><Td className={`text-right ${toneClass(entry.return20d)}`}>{signedPct(entry.return20d)}</Td>
              <Td className={`text-right ${toneClass(entry.return60d)}`}>{signedPct(entry.return60d)}</Td><Td className={`text-right ${toneClass(entry.ma200Gap)}`}>{signedPct(entry.ma200Gap)}</Td><Td>{entry.phase}</Td>
            </Tr>)}</TBody>
          </Table>
        </Card>}
        <AdSlot />
        <p className="m-0 text-sm text-muted-foreground">추세 국면과 지표의 의미는 <Link href="/guide/moving-averages-and-chart-phase">이동평균선과 추세 국면 가이드</Link>를 참고하세요. 이 기록은 정보 제공용이며 매수·매도 추천이 아닙니다.</p>
      </>}
    </AppShell>
  );
}
