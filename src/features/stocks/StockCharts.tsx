import { fixed } from "../../lib/format";
import type { LeaderEntry, QuoteEntry, SiteSnapshot } from "./siteSnapshot";

/**
 * One cell per published report (oldest left, newest right); filled where the stock was chosen
 * as a sector or theme leader. Pure SVG so the prerender script can render it too.
 */
export function SelectionStrip({ reports, leaderships }: { reports: SiteSnapshot["reports"]; leaderships: LeaderEntry[] }) {
  const ordered = [...reports].reverse();
  const selected = new Set(leaderships.map((entry) => entry.date));
  const count = ordered.filter((report) => selected.has(report.displayDate)).length;
  if (!ordered.length) return null;
  const cell = 100 / ordered.length;
  return <figure className="m-0 flex flex-col gap-1">
    <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="h-6 w-full" role="img"
      aria-label={`최근 ${ordered.length}개 리포트 중 ${count}개 리포트에서 대장주로 선정`}>
      {ordered.map((report, index) => <rect key={report.displayDate} x={index * cell + cell * 0.1} y={0} width={cell * 0.8} height={10} rx={0.6}
        className={selected.has(report.displayDate) ? "fill-primary" : "fill-border"}><title>{report.displayDate}{selected.has(report.displayDate) ? " 선정" : ""}</title></rect>)}
    </svg>
    <figcaption className="flex flex-col gap-0.5 text-xs text-muted-foreground">
      <span className="flex justify-between gap-2"><span>{ordered[0].displayDate}</span><span className="text-right">{ordered[ordered.length - 1].displayDate}</span></span>
      <span className="text-center">칸 하나 = 리포트 1개 · 진한 칸 = 대장주 선정</span>
    </figcaption>
  </figure>;
}

/** Closing prices recorded in the reports, oldest to newest. Rising red, falling blue (Korean convention). */
export function CloseTrend({ quotes }: { quotes: QuoteEntry[] }) {
  const points = [...quotes].reverse().filter((entry): entry is QuoteEntry & { close: number } => entry.close !== null && Number.isFinite(entry.close));
  if (points.length < 2) return null;
  const closes = points.map((entry) => entry.close);
  const low = Math.min(...closes), high = Math.max(...closes);
  const span = high - low || 1;
  const path = points.map((entry, index) => `${(index / (points.length - 1)) * 100},${38 - ((entry.close - low) / span) * 36}`).join(" ");
  const first = points[0], last = points[points.length - 1];
  const rising = last.close >= first.close;
  return <figure className="m-0 flex flex-col gap-1">
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-28 w-full" role="img"
      aria-label={`${first.date} ${fixed(first.close)}에서 ${last.date} ${fixed(last.close)}까지의 종가 흐름, 최고 ${fixed(high)}, 최저 ${fixed(low)}`}>
      <polyline points={path} fill="none" vectorEffect="non-scaling-stroke" strokeWidth={2} strokeLinejoin="round" className={rising ? "stroke-up" : "stroke-down"} />
    </svg>
    <figcaption className="flex flex-col gap-0.5 text-xs text-muted-foreground">
      <span className="flex justify-between gap-2"><span>{first.date} · {fixed(first.close)}</span><span className="text-right">{last.date} · {fixed(last.close)}</span></span>
      <span className="text-center">기간 최고 {fixed(high)} · 최저 {fixed(low)}</span>
    </figcaption>
  </figure>;
}
