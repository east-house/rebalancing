import { useState } from "react";

import { Link } from "../../app/navigation";
import { slugify } from "../../app/routes";
import AdSlot from "../../components/AdSlot";
import AppShell from "../../components/AppShell";
import { Alert } from "../../components/ui/feedback";
import SectionSidebar from "../../components/SectionSidebar";
import { CONFIRMATION_HELP, CONFIRMATIONS, dotDate, groupByTopic, NEWS_GROUP_TITLES, type Confirmation, type NewsGroupKind, type NewsTopic } from "./newsDigest";
import { ConfirmationBadge, NewsRow } from "./NewsRow";
import { useNewsDigest } from "./useNewsDigest";

const BAR: Record<Confirmation, string> = {
  "주가 반영": "bg-success",
  "일부 반영": "bg-warn",
  "미반영": "bg-destructive",
  "지수 반응": "bg-subtle-foreground/40",
  "확인 불가": "bg-border",
};

function ConfirmationBar({ topic }: { topic: NewsTopic }) {
  const total = topic.items.length;
  const parts = [...CONFIRMATIONS, "확인 불가" as const].filter((key) => topic.counts[key]);
  return (
    <div className="flex flex-col gap-1.5">
      <div aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-muted">
        {parts.map((key) => <span key={key} className={BAR[key]} style={{ width: `${(topic.counts[key] / total) * 100}%` }} />)}
      </div>
      <p className="m-0 text-xs text-muted-foreground">{parts.map((key) => `${key} ${topic.counts[key]}`).join(" · ")}</p>
    </div>
  );
}

/** Each topic opens with its latest news; older ones stay one click away. */
const TOPIC_PREVIEW = 5;

function TopicSection({ topic }: { topic: NewsTopic }) {
  const [expanded, setExpanded] = useState(false);
  const hidden = topic.items.length - TOPIC_PREVIEW;
  const shown = expanded ? topic.items : topic.items.slice(0, TOPIC_PREVIEW);
  return (
    <section id={`topic-${topic.slug}`} aria-labelledby={`topic-${topic.slug}-title`} className="flex flex-col gap-3 rounded-[10px] border bg-card p-4 md:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`topic-${topic.slug}-title`} className="m-0 text-base font-bold">{topic.topic} <span className="text-sm font-normal text-muted-foreground">{topic.items.length}건</span></h3>
        {topic.theme && <Link href={`/themes/${encodeURIComponent(slugify(topic.theme))}`} className="text-xs font-semibold">{topic.theme} 테마 흐름 보기 →</Link>}
      </div>
      <ConfirmationBar topic={topic} />
      <ul className="m-0 flex list-none flex-col p-0">{shown.map((item) => <NewsRow key={`${item.date}-${item.url || item.headline}`} item={item} />)}</ul>
      {hidden > 0 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}
        className="self-start rounded-md border bg-card px-3 py-1.5 text-xs font-semibold text-subtle-foreground hover:bg-muted hover:text-foreground">
        {expanded ? "접기" : `이전 뉴스 ${hidden}건 더 보기`}
      </button>}
    </section>
  );
}

const GROUP_HELP: Record<NewsGroupKind, string> = {
  theme: "리포트의 테마 상대강도 순위와 같은 묶음입니다. 테마 ETF가 그날 실제로 움직였는지 함께 확인합니다.",
  issue: "금리·물가·고용·유가·실적처럼 특정 테마가 아니라 시장 전체에 영향을 주는 뉴스입니다. S&P 500·나스닥100의 반응으로 확인합니다.",
};
const GROUP_ORDER: NewsGroupKind[] = ["theme", "issue"];

/** News tab: the latest reports' news by theme and market issue, each with the price check made that day. */
export default function NewsPage() {
  const { digest, error } = useNewsDigest();
  const topics = digest ? groupByTopic(digest.items) : [];
  const groups = GROUP_ORDER
    .map((kind) => ({ kind, topics: topics.filter((topic) => topic.kind === kind) }))
    .filter((group) => group.topics.length);
  const first = digest?.reports.at(-1)?.displayDate;
  const last = digest?.reports[0]?.displayDate;
  const sidebar = <SectionSidebar label="뉴스" groups={groups.map((group) => ({
    title: NEWS_GROUP_TITLES[group.kind],
    items: group.topics.map((topic) => ({ href: `#topic-${topic.slug}`, label: topic.topic })),
  }))} />;
  return (
    <AppShell current="news" footerNote="미국 시장 뉴스" sidebar={sidebar}>
      {/* The tab already names the page; the heading stays for screen readers and search. */}
      <h1 className="sr-only">미국 시장 뉴스</h1>
      {error && !digest && <Alert variant="destructive" role="alert">{error}</Alert>}
      {!digest && !error && <p role="status" className="m-0 text-sm text-muted-foreground">뉴스를 불러오는 중입니다.</p>}
      {digest && <>
        <div className="flex flex-col gap-2 rounded-[10px] border bg-card p-4 text-xs text-muted-foreground md:p-5">
          <p className="m-0 text-sm text-foreground">
            {first && last ? <>{dotDate(first)} ~ {dotDate(last)} 리포트 {digest.reports.length}개 · 뉴스 {digest.items.length}건</> : "표시할 뉴스가 없습니다."}
          </p>
          <p className="m-0">뉴스가 나온 날 관련 테마나 지수가 실제로 움직였는지 함께 보면, 제목만 보고 판단하는 실수를 줄일 수 있습니다.</p>
          <dl className="m-0 grid gap-1.5 sm:grid-cols-2">
            {CONFIRMATIONS.map((key) => (
              <div key={key} className="flex items-start gap-2"><dt><ConfirmationBadge value={key} /></dt><dd className="m-0">{CONFIRMATION_HELP[key]}</dd></div>
            ))}
          </dl>
        </div>
        {groups.map((group, groupIndex) => (
          <section key={group.kind} aria-labelledby={`news-group-${group.kind}`} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h2 id={`news-group-${group.kind}`} className="m-0 text-lg font-bold">{NEWS_GROUP_TITLES[group.kind]}</h2>
              <p className="m-0 text-xs text-muted-foreground">{GROUP_HELP[group.kind]}</p>
            </div>
            {group.topics.map((topic) => <TopicSection key={topic.slug} topic={topic} />)}
            {groupIndex === 0 && <AdSlot />}
          </section>
        ))}
        <p className="m-0 text-sm text-muted-foreground">주가 반영 여부는 방향을 맞히는 신호가 아니라 뉴스가 실제 매매로 이어졌는지 보는 참고 자료입니다. 읽는 법은 <Link href="/guide/read-market-report">시장 리포트 읽는 법</Link>에서 설명합니다.</p>
      </>}
    </AppShell>
  );
}
