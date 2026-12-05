import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";

import { Link, scrollToHash } from "../../app/navigation";
import AdSlot from "../../components/AdSlot";
import AppShell, { PageHeader } from "../../components/AppShell";
import StocksSidebar from "./StocksSidebar";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert, Badge } from "../../components/ui/feedback";
import { Button } from "../../components/ui/button";
import { Field, Input, NativeSelect } from "../../components/ui/form";
import { Segmented } from "../../components/ui/segmented";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { fixed, signedPct, toneClass } from "../../lib/format";
import type { GroupRecord, InstrumentRecord } from "./siteSnapshot";
import { useSiteSnapshot } from "./useSiteSnapshot";
import { GROUP_HELP, NewsLegend, TopicSection } from "../news/NewsSections";
import { ConfirmationBadge } from "../news/NewsRow";
import { groupByTopic, NEWS_GROUP_TITLES, type NewsTopic } from "../news/newsDigest";
import { useNewsDigest } from "../news/useNewsDigest";

export const KIND_LABEL: Record<InstrumentRecord["kind"], string> = { stock: "개별 종목", index: "지수", etf: "ETF·위험자산" };

export function SnapshotNote({ date, count }: { date: string; count: number }) {
  return <p className="m-0 text-xs text-muted-foreground">최근 {count}개 시장 리포트(최신 {date} 보고일)를 모은 기록입니다. 새 리포트는 사이트를 다시 배포할 때 반영됩니다.</p>;
}

export type ListKind = "all" | InstrumentRecord["kind"];
export type ListSort = "selections" | "recent" | "ticker";
export interface ListState { q: string; kind: ListKind; sort: ListSort }

const KINDS: ListKind[] = ["all", "stock", "index", "etf"];
const SORTS: ListSort[] = ["selections", "recent", "ticker"];
const PAGE_SIZE = 50;

/** List filters live in the URL (?q=&kind=&sort=) so a filtered list can be shared and survives back/forward. */
export function readListState(search: string): ListState {
  const params = new URLSearchParams(search);
  const kind = params.get("kind") as ListKind | null;
  const sort = params.get("sort") as ListSort | null;
  return { q: params.get("q") ?? "", kind: kind && KINDS.includes(kind) ? kind : "all", sort: sort && SORTS.includes(sort) ? sort : "selections" };
}

export function listSearch(state: ListState): string {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set("q", state.q.trim());
  if (state.kind !== "all") params.set("kind", state.kind);
  if (state.sort !== "selections") params.set("sort", state.sort);
  const text = params.toString();
  return text ? `?${text}` : "";
}

const latestRecord = (item: InstrumentRecord) => [item.leaderships[0]?.date, item.quotes[0]?.date].filter(Boolean).sort().pop() ?? "";

/** Most recent recorded day move of an instrument and its report date (null when none was recorded). */
export function latestMove(item: InstrumentRecord): { value: number; date: string } | null {
  const entries = [...item.quotes, ...item.leaderships]
    .filter((entry): entry is typeof entry & { return1d: number } => typeof entry.return1d === "number")
    .sort((a, b) => b.date.localeCompare(a.date));
  return entries[0] ? { value: entries[0].return1d, date: entries[0].date } : null;
}

export function filterInstruments(items: InstrumentRecord[], state: ListState): InstrumentRecord[] {
  const q = state.q.trim().toLowerCase();
  const rows = items.filter((item) => (state.kind === "all" || item.kind === state.kind) && (!q || item.ticker.toLowerCase().includes(q) || item.name.toLowerCase().includes(q)));
  const byTicker = (a: InstrumentRecord, b: InstrumentRecord) => a.ticker.localeCompare(b.ticker);
  if (state.sort === "ticker") return rows.sort(byTicker);
  if (state.sort === "recent") return rows.sort((a, b) => latestRecord(b).localeCompare(latestRecord(a)) || b.leaderships.length - a.leaderships.length || byTicker(a, b));
  return rows.sort((a, b) => b.leaderships.length - a.leaderships.length || b.quotes.length - a.quotes.length || byTicker(a, b));
}

/** Rank places gained since the previous session: ▲ up, ▼ down, – unchanged. */
export function RankMove({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return null;
  const label = value > 0 ? `▲${value}` : value < 0 ? `▼${Math.abs(value)}` : "–";
  const title = value > 0 ? `전 거래일보다 ${value}계단 상승` : value < 0 ? `전 거래일보다 ${Math.abs(value)}계단 하락` : "전 거래일과 같은 순위";
  return <small className={`ml-1 tabular-nums ${toneClass(value)}`} title={title} aria-label={title}>{label}</small>;
}

/** A theme's news in the ranking row: count and the price reaction of its latest item, linking to the news below. */
function ThemeNewsCell({ topic }: { topic: NewsTopic | undefined }) {
  if (!topic) return <Td className="text-muted-foreground">—</Td>;
  return <Td><a href={`#topic-${topic.slug}`} className="inline-flex items-center gap-1.5 whitespace-nowrap">{topic.items.length}건 <ConfirmationBadge value={topic.items[0].confirmation} /></a></Td>;
}

function GroupTable({ groups, kind, news }: { groups: GroupRecord[]; kind: "sector" | "theme"; news?: Map<string, NewsTopic> }) {
  return <Table minWidth={news ? 760 : 640} stack>
    <THead><Tr><Th>순위 · {kind === "sector" ? "섹터" : "테마"}</Th><Th className="text-right">1일</Th><Th className="text-right">RS 점수</Th><Th className="text-right">20일 수익률</Th><Th>대장주</Th><Th>확산 여부</Th>{news && <Th>최근 뉴스 · 가격 반응</Th>}</Tr></THead>
    <TBody>{groups.map((group) => {
      const latest = group.history[0];
      return <Tr key={group.slug}>
        <Td><span className="mr-2 inline-block min-w-5 text-right text-muted-foreground tabular-nums">{latest?.rank ?? "—"}</span><Link href={`/${kind === "sector" ? "sectors" : "themes"}/${encodeURIComponent(group.slug)}`} className="font-semibold">{group.name}</Link><RankMove value={latest?.rankChange1d} /></Td>
        <Td className={`text-right ${toneClass(latest?.return1d)}`}>{signedPct(latest?.return1d)}</Td>
        <Td className="text-right">{fixed(latest?.score, 1)}</Td>
        <Td className={`text-right ${toneClass(latest?.return20d)}`}>{signedPct(latest?.return20d)}</Td>
        <Td>{latest?.leaderTicker ? <Link href={`/stocks/${encodeURIComponent(latest.leaderTicker)}`}>{latest.leader}</Link> : latest?.leader ?? "—"}</Td>
        <Td>{latest?.quality ?? "—"}</Td>
        {news && <ThemeNewsCell topic={news.get(group.name)} />}
      </Tr>;
    })}</TBody>
  </Table>;
}

export default function StocksPage() {
  const { snapshot, error } = useSiteSnapshot();
  const [list, setList] = useState<ListState>(() => readListState(typeof window === "undefined" ? "" : window.location.search));
  const [shown, setShown] = useState(PAGE_SIZE);
  const update = (patch: Partial<ListState>) => { setList((current) => ({ ...current, ...patch })); setShown(PAGE_SIZE); };
  useEffect(() => {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${listSearch(list)}${window.location.hash}`);
  }, [list]);
  // Opened as /stocks#news (the old /news, a sidebar or report link): go to that part once it renders.
  useEffect(() => { if (window.location.hash) scrollToHash(window.location.hash); }, []);
  const latestDate = snapshot?.latestReportDate ?? "";
  const latestMarketDate = snapshot?.reports.find((report) => report.displayDate === latestDate)?.marketDate ?? "";
  const groups = useMemo(() => {
    const current = (records: GroupRecord[]) => records.filter((g) => g.history[0]?.date === latestDate).sort((a, b) => (a.history[0]?.rank ?? 99) - (b.history[0]?.rank ?? 99));
    return { sectors: current(snapshot?.groups.filter((g) => g.kind === "sector") ?? []), themes: current(snapshot?.groups.filter((g) => g.kind === "theme") ?? []) };
  }, [snapshot, latestDate]);
  const instruments = useMemo(() => filterInstruments([...(snapshot?.instruments ?? [])], list), [snapshot, list]);
  const { digest, error: newsError } = useNewsDigest();
  const news = useMemo(() => {
    const topics = digest ? groupByTopic(digest.items) : [];
    const themeRank = new Map(groups.themes.map((group) => [group.name, group.history[0]?.rank ?? 99]));
    const rankOf = (topic: NewsTopic) => (topic.theme ? themeRank.get(topic.theme) ?? 99 : 99);
    const themes = topics.filter((topic) => topic.kind === "theme").sort((a, b) => rankOf(a) - rankOf(b));
    return {
      themes, issues: topics.filter((topic) => topic.kind === "issue"), rankOf,
      byTheme: new Map(themes.filter((topic) => topic.theme).map((topic) => [topic.theme as string, topic])),
    };
  }, [digest, groups.themes]);

  return (
    <AppShell current="themes" footerNote="섹터·테마 순위와 대장주 기록" sidebar={<StocksSidebar />}>
      <PageHeader eyebrow="테마 및 섹터" title="테마 및 섹터 흐름"
        description="매일 시장 리포트에서 매긴 섹터·테마 순위와 대장주, 테마별 뉴스와 그날의 가격 반응, 리포트에 등장한 종목·ETF 기록을 한곳에 모았습니다. 특정 종목의 매수·매도를 권유하지 않습니다." />
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      {!snapshot && !error && <p role="status" className="m-0 text-sm text-muted-foreground">종목 자료를 불러오는 중입니다.</p>}
      {snapshot && <>
        <SnapshotNote date={snapshot.latestReportDate} count={snapshot.reports.length} />
        <div className="grid grid-cols-1 gap-4 md:gap-6">
          <Card><CardHeader><CardTitle>섹터 상대강도 순위</CardTitle><CardDescription>{latestDate} 리포트(미국장 {latestMarketDate}) · S&amp;P 500 11개 섹터 · 1일은 그날 등락, ▲▼는 전 거래일 대비 순위 변화</CardDescription></CardHeader><GroupTable groups={groups.sectors} kind="sector" /></Card>
          <Card><CardHeader><CardTitle>테마 상대강도 순위</CardTitle><CardDescription>{latestDate} 리포트(미국장 {latestMarketDate}) · 테마별 대표 종목 묶음 · 1일은 기준 ETF 등락 · 뉴스는 아래 테마별 뉴스로 이어집니다</CardDescription></CardHeader><GroupTable groups={groups.themes} kind="theme" news={news.byTheme} /></Card>
        </div>
        <section id="news" aria-labelledby="news-title" className="flex scroll-mt-20 flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="news-title" className="m-0 text-lg font-bold">테마별 뉴스와 가격 반응</h2>
            <p className="m-0 text-xs text-muted-foreground">{GROUP_HELP.theme}</p>
          </div>
          {newsError && !digest && <Alert variant="warning">{newsError}</Alert>}
          {!digest && !newsError && <p role="status" className="m-0 text-sm text-muted-foreground">뉴스를 불러오는 중입니다.</p>}
          {digest && <NewsLegend digest={digest} />}
          {news.themes.map((topic) => { const rank = news.rankOf(topic); return <TopicSection key={topic.slug} topic={topic} rank={rank < 99 ? rank : undefined} />; })}
        </section>
        {news.issues.length > 0 && <section id="issues" aria-labelledby="issues-title" className="flex scroll-mt-20 flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="issues-title" className="m-0 text-lg font-bold">{NEWS_GROUP_TITLES.issue} 뉴스</h2>
            <p className="m-0 text-xs text-muted-foreground">{GROUP_HELP.issue}</p>
          </div>
          {news.issues.map((topic) => <TopicSection key={topic.slug} topic={topic} />)}
        </section>}
        <AdSlot />
        <Card id="instruments" className="flex scroll-mt-20 flex-col gap-3">
          <CardHeader className="mb-0"><CardTitle>종목·ETF 목록</CardTitle><CardDescription>리포트에 한 번 이상 등장한 종목, 지수, ETF·위험자산 {snapshot.instruments.length}개</CardDescription></CardHeader>
          <div className="flex flex-wrap items-end gap-3">
            <Field className="w-full sm:w-64">종목 검색<span className="relative"><Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="종목 검색" placeholder="티커 또는 이름" value={list.q} onChange={(e) => update({ q: e.target.value })} className="pl-9" /></span></Field>
            <Field className="w-full sm:w-44">정렬<NativeSelect aria-label="정렬" value={list.sort} onChange={(e) => update({ sort: e.target.value as ListSort })}>
              <option value="selections">대장주 선정 많은 순</option><option value="recent">최근 기록 순</option><option value="ticker">티커 순</option></NativeSelect></Field>
            <Segmented label="종류" mode="toggle" value={list.kind} onChange={(kind) => update({ kind })} items={[{ value: "all", label: "전체" }, { value: "stock", label: "개별 종목" }, { value: "index", label: "지수" }, { value: "etf", label: "ETF·위험자산" }]} />
          </div>
          <p className="m-0 text-xs text-muted-foreground" aria-live="polite">{instruments.length}개 중 {Math.min(shown, instruments.length)}개 표시</p>
          <Table minWidth={640} stack>
            <THead><Tr><Th>종목</Th><Th className="text-right">최근 1일</Th><Th className="text-right">대장주 선정</Th><Th>최근 기록</Th><Th>최근 추세 국면</Th></Tr></THead>
            <TBody>{instruments.slice(0, shown).map((item) => {
              const lead = item.leaderships[0], quote = item.quotes[0];
              const move = latestMove(item);
              return <Tr key={item.ticker}>
                <Td className="min-w-44"><Link href={`/stocks/${encodeURIComponent(item.ticker)}`} className="font-semibold">{item.ticker}</Link>{item.kind !== "stock" && <Badge className="ml-2">{KIND_LABEL[item.kind]}</Badge>}<small>{item.name}</small></Td>
                <Td className={`text-right ${toneClass(move?.value)}`}>{signedPct(move?.value)}{move ? <small>{move.date}</small> : null}</Td>
                <Td className="text-right">{item.leaderships.length ? `${item.leaderships.length}회` : "—"}</Td>
                <Td>{lead ? `${lead.date} · ${lead.group}` : quote ? `${quote.date} 리포트` : "—"}</Td>
                <Td>{lead?.phase ?? quote?.phase ?? "—"}</Td>
              </Tr>;
            })}
            {instruments.length === 0 && <Tr><Td colSpan={5} className="text-muted-foreground">조건에 맞는 종목이 없습니다.</Td></Tr>}</TBody>
          </Table>
          {shown < instruments.length && <Button variant="outline" className="self-center" onClick={() => setShown((count) => count + PAGE_SIZE)}>더 보기 ({instruments.length - shown}개 남음)</Button>}
        </Card>
      </>}
    </AppShell>
  );
}
