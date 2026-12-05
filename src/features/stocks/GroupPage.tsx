import { useMemo } from "react";

import { Link } from "../../app/navigation";
import { slugify } from "../../app/routes";
import AdSlot from "../../components/AdSlot";
import AppShell, { PageHeader } from "../../components/AppShell";
import StocksSidebar from "./StocksSidebar";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { fixed, plainPct, signedPct, toneClass } from "../../lib/format";
import { newsForTheme } from "../news/newsDigest";
import { NewsRow } from "../news/NewsRow";
import { useNewsDigest } from "../news/useNewsDigest";
import type { GroupRecord, SiteSnapshot } from "./siteSnapshot";
import { RankMove, SnapshotNote } from "./StocksPage";
import { useSiteSnapshot } from "./useSiteSnapshot";

export function groupSummary(group: GroupRecord, snapshot: Pick<SiteSnapshot, "reports">): string {
  const kind = group.kind === "sector" ? "섹터" : "테마";
  const latest = group.history[0];
  if (!latest) return `${group.name} ${kind}의 리포트 기록입니다.`;
  const leaders = [...new Set(group.history.map((entry) => entry.leader).filter(Boolean))];
  const ranks = group.history.map((entry) => entry.rank).filter((rank): rank is number => rank !== null);
  const best = ranks.length ? Math.min(...ranks) : null;
  return `${group.name} ${kind}는 ${latest.date} 보고일 기준 ${latest.rank ?? "—"}위(점수 ${fixed(latest.score, 1)})이며 흐름은 '${latest.quality}'입니다. 최근 ${snapshot.reports.length}개 리포트에서 최고 순위는 ${best ?? "—"}위였고, 대장주로는 ${leaders.slice(0, 5).join(", ")}${leaders.length > 5 ? " 등" : ""}이 선정되었습니다.`;
}

const THEME_NEWS_LIMIT = 5;

/** Theme pages: the latest news on the theme's topic, with the price check made that day. */
function ThemeNews({ theme }: { theme: string }) {
  const { digest } = useNewsDigest();
  const items = newsForTheme(digest, theme).slice(0, THEME_NEWS_LIMIT);
  if (!items.length) return null;
  const slug = slugify(items[0].topic);
  return (
    <Card>
      <CardHeader><CardTitle>관련 뉴스</CardTitle><CardDescription>{items[0].topic} 뉴스와 그날 이 테마의 가격 반응입니다.</CardDescription></CardHeader>
      <ul className="m-0 flex list-none flex-col p-0">{items.map((item) => <NewsRow key={`${item.date}-${item.url || item.headline}`} item={item} />)}</ul>
      <p className="m-0 mt-3 border-t pt-3 text-right text-xs font-semibold"><Link href={`/news#topic-${slug}`}>{items[0].topic} 뉴스 전체 보기 →</Link></p>
    </Card>
  );
}

export default function GroupPage({ kind, slug }: { kind: "sector" | "theme"; slug: string }) {
  const { snapshot, error } = useSiteSnapshot();
  const group = useMemo(() => snapshot?.groups.find((g) => g.kind === kind && g.slug === slug), [snapshot, kind, slug]);
  const label = kind === "sector" ? "섹터" : "테마";
  return (
    <AppShell current="themes" footerNote={`${label}별 리포트 기록`} sidebar={<StocksSidebar />}>
      <PageHeader eyebrow={<Link href="/stocks" className="no-underline">테마 및 섹터 · {label}</Link>} title={group ? `${group.name} ${label}` : `${label} 기록`}
        description={group && snapshot ? groupSummary(group, snapshot) : undefined} />
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      {!snapshot && !error && <p role="status" className="m-0 text-sm text-muted-foreground">자료를 불러오는 중입니다.</p>}
      {snapshot && !group && <Alert variant="warning">최근 리포트에 해당 {label} 기록이 없습니다. <Link href="/stocks">섹터·테마 목록</Link>을 확인하세요.</Alert>}
      {snapshot && group && <>
        <SnapshotNote date={snapshot.latestReportDate} count={snapshot.reports.length} />
        {group.proxy && <p className="m-0 text-sm">기준 ETF: <Link href={`/stocks/${encodeURIComponent(group.proxy)}`} className="font-semibold">{group.proxy}</Link> · 테마 수익률과 추세 국면은 이 ETF로 계산합니다.</p>}
        {kind === "theme" && <ThemeNews theme={group.name} />}
        <Card>
          <CardHeader><CardTitle>날짜별 순위와 대장주</CardTitle><CardDescription>상대강도(RS) 점수는 {label}끼리 비교한 0~100 백분위입니다. 1위라도 그날 올랐다는 뜻은 아닙니다.</CardDescription></CardHeader>
          <Table minWidth={900} stack>
            <THead><Tr><Th>보고일</Th><Th className="text-right">순위</Th><Th className="text-right">1일</Th><Th className="text-right">RS 점수</Th><Th className="text-right">5일</Th><Th className="text-right">20일</Th><Th className="text-right">S&amp;P 500 대비 20일</Th><Th className="text-right">50일선 위</Th><Th>확산 여부</Th><Th>대장주 / 추세 국면</Th></Tr></THead>
            <TBody>{group.history.map((entry) => <Tr key={entry.date}>
              <Td><Link href={`/market/${entry.date}`}>{entry.date}</Link></Td><Td className="text-right">{entry.rank ?? "—"}<RankMove value={entry.rankChange1d} /></Td><Td className={`text-right ${toneClass(entry.return1d)}`}>{signedPct(entry.return1d)}</Td><Td className="text-right">{fixed(entry.score, 1)}</Td>
              <Td className={`text-right ${toneClass(entry.return5d)}`}>{signedPct(entry.return5d)}</Td><Td className={`text-right ${toneClass(entry.return20d)}`}>{signedPct(entry.return20d)}</Td>
              <Td className={`text-right ${toneClass(entry.relative20d)}`}>{signedPct(entry.relative20d)}</Td><Td className="text-right">{plainPct(entry.breadth50)}</Td><Td>{entry.quality}</Td>
              <Td>{entry.leaderTicker ? <Link href={`/stocks/${encodeURIComponent(entry.leaderTicker)}`}>{entry.leader}</Link> : entry.leader}<small>{entry.leaderPhase}</small></Td>
            </Tr>)}</TBody>
          </Table>
        </Card>
        <AdSlot />
        <p className="m-0 text-sm text-muted-foreground">RS 점수와 확산 여부 판단 방법은 <Link href="/guide/sector-theme-strength">섹터·테마 상대강도 읽기</Link>에서 설명합니다.</p>
      </>}
    </AppShell>
  );
}
