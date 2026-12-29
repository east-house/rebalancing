import { useEffect, useMemo } from "react";

import { Link, scrollToHash } from "../../app/navigation";
import { slugify } from "../../app/routes";
import AdSlot from "../../components/AdSlot";
import AppShell, { PageHeader } from "../../components/AppShell";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { PageSkeleton } from "../../components/ui/skeleton";
import { Alert } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { fixed, signedPct, toneClass } from "../../lib/format";
import { ConfirmationBadge } from "../news/NewsRow";
import { GROUP_HELP, NewsLegend, SECTOR_NEWS_HELP, TopicSection } from "../news/NewsSections";
import { groupByTopic, sectorNews, topicOf, type NewsTopic } from "../news/newsDigest";
import { useNewsDigest } from "../news/useNewsDigest";
import type { GroupRecord, InstrumentRecord } from "./siteSnapshot";
import StocksSidebar from "./StocksSidebar";
import { useSiteSnapshot } from "./useSiteSnapshot";

export const KIND_LABEL: Record<InstrumentRecord["kind"], string> = { stock: "개별 종목", index: "지수", etf: "ETF·위험자산" };

export function SnapshotNote({ date, count }: { date: string; count: number }) {
  return <p className="m-0 text-xs text-muted-foreground">최근 {count}개 시장 리포트(최신 {date} 보고일)를 모은 기록입니다. 새 리포트가 발행되면 사이트를 다시 배포하면서 반영됩니다.</p>;
}

/** Rank places gained (▲ up, ▼ down, – unchanged); "—" when the report has no earlier rank to compare. */
export function RankMove({ value, span = "전 거래일" }: { value: number | null | undefined; span?: string }) {
  if (value === null || value === undefined) return <span className="text-muted-foreground" title="비교할 이전 순위 없음">—</span>;
  const label = value > 0 ? `▲${value}` : value < 0 ? `▼${Math.abs(value)}` : "–";
  const title = value > 0 ? `${span}보다 ${value}계단 상승` : value < 0 ? `${span}보다 ${Math.abs(value)}계단 하락` : `${span}과 같은 순위`;
  return <span className={`font-semibold tabular-nums ${toneClass(value)}`} title={title} aria-label={title}>{label}</span>;
}

/** Group key used by sector news: the sector's English GICS key, as a slug ("information-technology"). */
const sectorKeyOf = (group: GroupRecord) => group.slug;
/** Slug of a group's news card; TopicSection renders it as id="topic-<slug>". */
const cardSlug = (kind: "sector" | "theme", group: GroupRecord) => `${kind}-news-${group.slug}`;

/** News count and the price reaction of the latest item, linking to the group's news card below. */
function NewsCell({ topic, anchor }: { topic: NewsTopic | undefined; anchor: string }) {
  if (!topic) return <Td className="text-muted-foreground">—</Td>;
  return <Td><a href={`#topic-${anchor}`} className="inline-flex items-center gap-1.5 whitespace-nowrap">{topic.items.length}건 <ConfirmationBadge value={topic.items[0].confirmation} /></a></Td>;
}

function GroupTable({ groups, kind, news }: { groups: GroupRecord[]; kind: "sector" | "theme"; news: Map<string, NewsTopic> }) {
  return <Table minWidth={860} stack>
    <THead><Tr>
      <Th>순위 · {kind === "sector" ? "섹터" : "테마"}</Th><Th className="text-right">전일 대비</Th><Th className="text-right">5일 전 대비</Th>
      <Th className="text-right">1일</Th><Th className="text-right">RS 점수</Th><Th className="text-right">20일 수익률</Th><Th>대장주</Th><Th>확산 여부</Th><Th>뉴스 · 가격 반응</Th>
    </Tr></THead>
    <TBody>{groups.map((group) => {
      const latest = group.history[0];
      return <Tr key={group.slug}>
        <Td><span className="mr-2 inline-block min-w-5 text-right text-muted-foreground tabular-nums">{latest?.rank ?? "—"}</span><Link href={`/${kind === "sector" ? "sectors" : "themes"}/${encodeURIComponent(group.slug)}`} className="font-semibold">{group.name}</Link></Td>
        <Td className="text-right"><RankMove value={latest?.rankChange1d} /></Td>
        <Td className="text-right"><RankMove value={latest?.rankChange5d} span="5거래일 전" /></Td>
        <Td className={`text-right ${toneClass(latest?.return1d)}`}>{signedPct(latest?.return1d)}</Td>
        <Td className="text-right">{fixed(latest?.score, 1)}</Td>
        <Td className={`text-right ${toneClass(latest?.return20d)}`}>{signedPct(latest?.return20d)}</Td>
        <Td>{latest?.leaderTicker ? <Link href={`/stocks/${encodeURIComponent(latest.leaderTicker)}`}>{latest.leader}</Link> : latest?.leader ?? "—"}</Td>
        <Td>{latest?.quality ?? "—"}</Td>
        <NewsCell topic={news.get(group.slug)} anchor={cardSlug(kind, group)} />
      </Tr>;
    })}</TBody>
  </Table>;
}

/** Theme and sector news in ranking order, keyed by the group's slug. */
function useGroupNews(sectors: GroupRecord[], themes: GroupRecord[]) {
  const { digest, error } = useNewsDigest();
  const news = useMemo(() => {
    const topics = digest ? groupByTopic(digest.items) : [];
    const themeTopics = new Map(topics.filter((topic) => topic.theme).map((topic) => [topic.theme as string, topic]));
    const bySector = sectorNews(topics);
    const themeNews = new Map(themes.flatMap((group): Array<[string, NewsTopic]> => {
      const topic = themeTopics.get(group.name);
      return topic ? [[group.slug, topic]] : [];
    }));
    const sectorNewsMap = new Map(sectors.flatMap((group): Array<[string, NewsTopic]> => {
      const items = [...bySector].find(([key]) => slugify(key) === sectorKeyOf(group))?.[1];
      return items?.length ? [[group.slug, topicOf(group.name, cardSlug("sector", group), items)]] : [];
    }));
    return { themes: themeNews, sectors: sectorNewsMap };
  }, [digest, sectors, themes]);
  return { digest, error, news };
}

function NewsCards({ groups, kind, news }: { groups: GroupRecord[]; kind: "sector" | "theme"; news: Map<string, NewsTopic> }) {
  const shown = groups.filter((group) => news.has(group.slug));
  if (!shown.length) return <p className="m-0 text-sm text-muted-foreground">최근 리포트에 {kind === "sector" ? "섹터" : "테마"}와 연결된 뉴스가 없습니다.</p>;
  return <>{shown.map((group) => (
    <TopicSection key={group.slug} topic={{ ...news.get(group.slug)!, slug: cardSlug(kind, group) }} rank={group.history[0]?.rank ?? undefined}
      link={{ href: `/${kind === "sector" ? "sectors" : "themes"}/${encodeURIComponent(group.slug)}`, label: `${group.name} 흐름 보기 →` }} />
  ))}</>;
}

/** 테마 및 섹터: sector and theme rankings with rank changes, then their news. Market-wide news is in the market report. */
export default function StocksPage() {
  const { snapshot, error } = useSiteSnapshot();
  // Opened as /stocks#news (the old /news, a sidebar or report link): go to that part once it renders.
  useEffect(() => { if (window.location.hash) scrollToHash(window.location.hash); }, []);
  const latestDate = snapshot?.latestReportDate ?? "";
  const latestMarketDate = snapshot?.reports.find((report) => report.displayDate === latestDate)?.marketDate ?? "";
  const groups = useMemo(() => {
    const current = (records: GroupRecord[]) => records.filter((g) => g.history[0]?.date === latestDate).sort((a, b) => (a.history[0]?.rank ?? 99) - (b.history[0]?.rank ?? 99));
    return { sectors: current(snapshot?.groups.filter((g) => g.kind === "sector") ?? []), themes: current(snapshot?.groups.filter((g) => g.kind === "theme") ?? []) };
  }, [snapshot, latestDate]);
  const { digest, error: newsError, news } = useGroupNews(groups.sectors, groups.themes);
  const basis = `${latestDate} 리포트(미국장 ${latestMarketDate})`;

  return (
    <AppShell current="themes" footerNote="섹터·테마 순위와 뉴스" sidebar={<StocksSidebar />}>
      <PageHeader scene="summits" title="테마 및 섹터 흐름"
        description={<>매일 시장 리포트에서 매긴 섹터·테마 순위와 순위 변화, 대장주, 섹터·테마별 뉴스와 그날의 가격 반응을 한곳에 모았습니다. 금리·물가·고용처럼 시장 전체에 걸친 뉴스는 <Link href="/market#issue-news">시장 리포트</Link>에서 봅니다. 특정 종목의 매수·매도를 권유하지 않습니다.</>} />
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      {!snapshot && !error && <PageSkeleton label="순위 자료를 불러오는 중입니다." blocks={["h-14", "h-[60rem] md:h-[36rem]", "h-[60rem] md:h-[36rem]"]} />}
      {snapshot && <>
        <SnapshotNote date={snapshot.latestReportDate} count={snapshot.reports.length} />
        <Card id="sectors" className="scroll-mt-20"><CardHeader><CardTitle>섹터 상대강도 순위</CardTitle><CardDescription>{basis} · S&amp;P 500 11개 섹터 · ▲▼는 순위 변화(전일 대비, 5거래일 전 대비) · 1일은 그날 등락</CardDescription></CardHeader><GroupTable groups={groups.sectors} kind="sector" news={news.sectors} /></Card>
        <Card id="themes" className="scroll-mt-20"><CardHeader><CardTitle>테마 상대강도 순위</CardTitle><CardDescription>{basis} · 테마별 대표 종목 묶음 · ▲▼는 순위 변화(전일 대비, 5거래일 전 대비) · 1일은 기준 ETF 등락</CardDescription></CardHeader><GroupTable groups={groups.themes} kind="theme" news={news.themes} /></Card>
        <AdSlot />
        <section id="news" aria-labelledby="news-title" className="sheet flex scroll-mt-20 flex-col gap-8">
          <h2 id="news-title" className="m-0 text-xl font-extrabold tracking-tight">뉴스</h2>
          {newsError && !digest && <Alert variant="warning">{newsError}</Alert>}
          {!digest && !newsError && <p role="status" className="m-0 text-sm text-muted-foreground">뉴스를 불러오는 중입니다.</p>}
          {digest && <NewsLegend digest={digest} />}
          {digest && <>
            <section id="theme-news" aria-labelledby="theme-news-title" className="flex scroll-mt-20 flex-col gap-8">
              <div className="flex flex-col gap-1"><h3 id="theme-news-title" className="m-0 text-lg font-bold">테마별 뉴스</h3><p className="m-0 text-xs text-muted-foreground">{GROUP_HELP.theme}</p></div>
              <NewsCards groups={groups.themes} kind="theme" news={news.themes} />
            </section>
            <section id="sector-news" aria-labelledby="sector-news-title" className="flex scroll-mt-20 flex-col gap-8">
              <div className="flex flex-col gap-1"><h3 id="sector-news-title" className="m-0 text-lg font-bold">섹터별 뉴스</h3><p className="m-0 text-xs text-muted-foreground">{SECTOR_NEWS_HELP}</p></div>
              <NewsCards groups={groups.sectors} kind="sector" news={news.sectors} />
            </section>
          </>}
        </section>
      </>}
    </AppShell>
  );
}
