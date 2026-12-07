import { useState } from "react";

import type { CandleBar } from "../../api/marketReports";
import { Link } from "../../app/navigation";
import { Badge } from "../../components/ui/feedback";
import { pct } from "../market-report/reportFormat";
import CandleChart from "./CandleChart";
import { price, SETUP_BADGE, targetLines } from "./swingDisplay";
import type { SwingCandidate } from "./tradingRules";

type CardProps = { item: SwingCandidate; i1?: string; isPriority: boolean; open: boolean; onToggle: () => void; bars: CandleBar[] | undefined };

/** The numbers that decide the trade: price, stop and take-profit points. */
function Levels({ item }: { item: SwingCandidate }) {
  const plan = item.plan;
  const targets = plan?.targets ?? [];
  return (
    <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-md bg-muted/50 p-2.5 text-sm tabular-nums">
      <div><dt className="text-xs text-muted-foreground">현재가</dt><dd className="m-0 font-semibold">{item.close === null ? "—" : price(item.close)}</dd></div>
      <div>
        <dt className="text-xs text-muted-foreground">손절</dt>
        <dd className="m-0 font-semibold text-destructive">{plan?.stop != null ? `${price(plan.stop)} (${pct(plan.stopPct)})` : "—"}</dd>
        {plan?.atrStop != null && <dd className="m-0 text-xs text-muted-foreground">ATR 2배 {price(plan.atrStop)}</dd>}
      </div>
      <div className="col-span-2">
        <dt className="text-xs text-muted-foreground">익절 예상</dt>
        <dd className="m-0 flex flex-wrap gap-x-3 font-semibold text-success">
          {targets.length === 0 && !item.mddTarget && <span className="text-foreground">—</span>}
          {targets[0] && <span>1차 {price(targets[0].price)} ({pct(targets[0].pct)})</span>}
          {item.mddTarget && <span>MDD {price(item.mddTarget.price)} ({pct(item.mddTarget.pct)})</span>}
          {targets[1] && <span>2차 {price(targets[1].price)} ({pct(targets[1].pct)})</span>}
        </dd>
      </div>
    </dl>
  );
}

function SwingCard({ item, i1, isPriority, open, onToggle, bars }: CardProps) {
  return (
    <li className={`grid gap-2 rounded-lg border p-3 ${isPriority ? "border-primary/40 bg-primary-soft/40" : "border-border"}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={onToggle} aria-expanded={open}
          className="cursor-pointer border-0 bg-transparent p-0 text-left text-base font-semibold text-primary">
          {item.ticker} <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        </button>
        <span className="text-xs text-muted-foreground">{item.name}</span>
        <span className="ml-auto flex gap-1">
          {isPriority && <Badge variant="buy">우선 후보</Badge>}
          <Badge variant={SETUP_BADGE[item.setup]}>{item.setup}</Badge>
        </span>
      </div>
      <p className="m-0 text-xs text-muted-foreground">
        {item.kind} · {item.group.split(" (")[0]} {item.groupRank}위 · {item.phase || "—"} · 20일 {pct(item.return20d)}
      </p>
      <Levels item={item} />
      <p className="m-0 text-xs">
        진입: {item.entry}
        {item.plan && <span className="text-muted-foreground"> (참고 {price(item.plan.entry)} · {item.plan.entryBasis})</span>}
      </p>
      {(i1 || item.warnings.length > 0) && (
        <div className="flex flex-wrap gap-1">
          {i1 && <Badge variant="primary">{i1}</Badge>}
          {item.warnings.map((warning) => <Badge key={warning} variant="warning">{warning}</Badge>)}
        </div>
      )}
      {open && (
        <div className="grid gap-1">
          {bars?.length
            ? <CandleChart ticker={item.ticker} bars={bars} stop={item.plan?.stop ?? null} stopLabel={item.plan?.stopBasis ?? null} targets={targetLines(item)} />
            : <p className="m-0 text-sm text-muted-foreground">이 리포트에는 {item.ticker}의 캔들 자료가 없습니다.</p>}
          <Link href={`/stocks/${encodeURIComponent(item.ticker)}`} className="text-xs">{item.ticker} 종목 화면으로 이동</Link>
        </div>
      )}
    </li>
  );
}

type Props = {
  rows: SwingCandidate[];
  priority: Set<string>;
  i1: Map<string, string>;
  candles: Record<string, CandleBar[]> | undefined;
  openKey: string | null;
  onToggle: (key: string) => void;
};

/** Phone layout: the priority candidates as cards, the other candidates folded behind a button. */
export default function SwingCards({ rows, priority, i1, candles, openKey, onToggle }: Props) {
  const [showAll, setShowAll] = useState(false);
  const first = rows.filter((item) => priority.has(item.key));
  const rest = rows.filter((item) => !priority.has(item.key));
  const card = (item: SwingCandidate) => (
    <SwingCard key={item.key} item={item} i1={i1.get(item.ticker)} isPriority={priority.has(item.key)}
      open={openKey === item.key} onToggle={() => onToggle(item.key)} bars={candles?.[item.ticker]} />
  );
  if (!rows.length) return <p className="m-0 text-sm text-muted-foreground">조건을 충족한 후보가 없습니다.</p>;
  return (
    <div className="grid gap-2">
      {first.length === 0 && <p className="m-0 text-sm text-muted-foreground">오늘은 우선 후보가 없습니다. 아래 관찰 후보를 확인합니다.</p>}
      <ul aria-label="우선 후보" className="m-0 grid list-none gap-2 p-0">{first.map(card)}</ul>
      {rest.length > 0 && (
        <button type="button" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll}
          className="cursor-pointer rounded-md border border-border bg-card px-3 py-2 text-sm font-semibold text-primary">
          {showAll ? "관찰 후보 접기" : `관찰 후보 ${rest.length}개 더 보기`}
        </button>
      )}
      {showAll && <ul aria-label="관찰 후보" className="m-0 grid list-none gap-2 p-0">{rest.map(card)}</ul>}
    </div>
  );
}
