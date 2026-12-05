import { useState } from "react";

import { Link } from "../../app/navigation";
import { slugify } from "../../app/routes";
import { CONFIRMATION_HELP, CONFIRMATIONS, dotDate, type Confirmation, type NewsDigest, type NewsGroupKind, type NewsTopic } from "./newsDigest";
import { ConfirmationBadge, NewsRow } from "./NewsRow";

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

/** One theme's (or market issue's) news with the price check made the day each item appeared. */
export function TopicSection({ topic, rank, link }: { topic: NewsTopic; rank?: number; link?: { href: string; label: string } }) {
  const [expanded, setExpanded] = useState(false);
  const hidden = topic.items.length - TOPIC_PREVIEW;
  const shown = expanded ? topic.items : topic.items.slice(0, TOPIC_PREVIEW);
  return (
    <section id={`topic-${topic.slug}`} aria-labelledby={`topic-${topic.slug}-title`} className="flex scroll-mt-20 flex-col gap-3 rounded-[10px] border bg-card p-4 md:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 id={`topic-${topic.slug}-title`} className="m-0 text-base font-bold">
          {rank !== undefined && <span className="mr-1.5 text-sm text-muted-foreground tabular-nums">{rank}위</span>}
          {topic.topic} <span className="text-sm font-normal text-muted-foreground">{topic.items.length}건</span>
        </h4>
        {link ? <Link href={link.href} className="text-xs font-semibold">{link.label}</Link>
          : topic.theme && <Link href={`/themes/${encodeURIComponent(slugify(topic.theme))}`} className="text-xs font-semibold">{topic.theme} 테마 흐름 보기 →</Link>}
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

/** Sector news is gathered from linked theme and industry topics; its price check stays the topic's own. */
export const SECTOR_NEWS_HELP = "섹터 상대강도 순위 순서입니다. 섹터 구성 종목이 많이 속한 테마의 뉴스와 원유(에너지)·금융 뉴스를 모았고, 가격 반응은 뉴스가 나온 날 해당 테마(또는 지수) 기준입니다.";

export const GROUP_HELP: Record<NewsGroupKind, string> = {
  theme: "테마 상대강도 순위 순서입니다. 뉴스가 나온 날 테마 ETF가 실제로 움직였는지 함께 확인합니다.",
  issue: "금리·물가·고용·유가·실적처럼 특정 테마가 아니라 시장 전체에 영향을 주는 뉴스입니다. S&P 500·나스닥100의 반응으로 확인합니다.",
};

/** Period covered and what the price-reaction badges mean. */
export function NewsLegend({ digest }: { digest: NewsDigest }) {
  const first = digest.reports.at(-1)?.displayDate;
  const last = digest.reports[0]?.displayDate;
  return (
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
  );
}
