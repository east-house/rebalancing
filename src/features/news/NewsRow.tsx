import { ExternalLink } from "lucide-react";

import { Link } from "../../app/navigation";
import { cn } from "../../lib/utils";
import { CONFIRMATION_HELP, dotDate, topicLabel, type Confirmation, type NewsItem } from "./newsDigest";

const TONE: Record<Confirmation, string> = {
  "주가 반영": "bg-success-soft text-success",
  "일부 반영": "bg-warn-soft text-warn",
  "미반영": "bg-destructive-soft text-destructive",
  "지수 반응": "bg-muted text-subtle-foreground",
  "확인 불가": "bg-muted text-muted-foreground",
};

export function ConfirmationBadge({ value }: { value: Confirmation }) {
  return <span title={CONFIRMATION_HELP[value]} className={cn("inline-flex shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold", TONE[value])}>{value}</span>;
}

/** One news cluster: headline to the source, the report's reading, and the same-day price check. */
export function NewsRow({ item, showTopic = false }: { item: NewsItem; showTopic?: boolean }) {
  return (
    <li className="flex flex-col gap-1.5 border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Link href={`/market/${item.date}`} className="font-semibold text-subtle-foreground no-underline hover:text-primary">{dotDate(item.date)} 리포트</Link>
        {showTopic && <span className="rounded bg-primary-soft px-1.5 py-0.5 font-semibold text-primary">{topicLabel(item.topic)}</span>}
        <span className="min-w-0 truncate">{item.sources}{item.itemCount > 1 ? ` · 기사 ${item.itemCount}건` : ""}</span>
      </div>
      {item.url
        ? <a href={item.url} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-1.5 text-sm font-semibold text-foreground no-underline hover:text-primary">
            <span className="min-w-0 [overflow-wrap:anywhere]">{item.headline}</span><ExternalLink aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
          </a>
        : <p className="m-0 text-sm font-semibold">{item.headline}</p>}
      <p className="m-0 text-xs text-muted-foreground">{item.tone && `${item.tone} · `}{item.interpretation}</p>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <ConfirmationBadge value={item.confirmation} />
        {item.priceNote && <span className="tabular-nums text-subtle-foreground">{item.priceNote}</span>}
      </div>
    </li>
  );
}
