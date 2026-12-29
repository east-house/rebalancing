import { useEffect, useState } from "react";

import type { ClosePoint } from "../../api/marketData";
import type { SwingAccount } from "../../api/swingAccount";
import { cn } from "../../lib/utils";
import { compareWithSpy, loadSpyCloses } from "./benchmark";

const pct = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(2)}%`;
const tone = (value: number) => (value > 0 ? "text-up" : value < 0 ? "text-down" : "");

/** Account and SPY over the same sessions, both on closing prices. */
export default function SpyComparison({ account }: { account: SwingAccount }) {
  const [prices, setPrices] = useState<ClosePoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadSpyCloses()
      .then((value) => { if (live) setPrices(value); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  const result = prices ? compareWithSpy(account, prices) : null;
  if (failed || (prices && !result)) return <p className="m-0 text-sm text-muted-foreground">같은 기간 SPY 가격이 없어 비교를 표시하지 못했습니다.</p>;
  const rows = result && [
    { name: "모의계좌", change: result.accountReturn, fall: result.accountDrawdown },
    { name: "현금을 BIL로 굴렸다면", ...(result.withBil ?? { change: null, fall: null }) },
    { name: "같은 기간 SPY", change: result.spyReturn, fall: result.spyDrawdown },
  ];
  return (
    <section aria-label="SPY와 비교" className="flex min-h-36 flex-col gap-2 rounded-lg border bg-card p-4">
      <h3 className="m-0 text-base font-bold">같은 기간 SPY와 비교</h3>
      {rows ? <table className="w-full text-sm">
        <thead><tr className="text-xs text-muted-foreground"><th className="py-1 text-left font-normal">구분</th><th className="py-1 text-right font-normal">수익률</th><th className="py-1 text-right font-normal">최대 낙폭</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.name} className="border-t"><th scope="row" className="py-1.5 text-left font-semibold">{row.name}</th>
          {row.change === null
            ? <td colSpan={2} className="py-1.5 text-right text-muted-foreground">BIL 가격 대기 중</td>
            : <><td className={cn("py-1.5 pl-2 text-right font-semibold whitespace-nowrap tabular-nums", tone(row.change))}>{pct(row.change)}</td><td className="py-1.5 pl-2 text-right whitespace-nowrap tabular-nums">{pct(row.fall)}</td></>}</tr>)}</tbody>
      </table> : <p role="status" className="m-0 text-sm text-muted-foreground">SPY 가격을 불러오는 중…</p>}
      {result && <p className="m-0 text-xs text-muted-foreground">계좌 시작 직전 종가부터 미국장 {result.through} 종가까지 · SPY는 배당 제외 · 최대 낙폭은 종가 고점 대비 가장 크게 내려간 폭</p>}
      {result && <p className="m-0 text-xs text-muted-foreground">BIL 줄은 비교용 계산입니다. 쉬는 현금을 1~3개월 미국 국채 ETF(BIL)에 넣었다고 보고 배당과 매매 수수료 {account.feeRate * 100}%를 반영했으며, 모의계좌의 현금과 수익률에는 들어가지 않습니다.</p>}
    </section>
  );
}
