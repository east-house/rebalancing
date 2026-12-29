import { useState } from "react";

import type { MarketReportBundle } from "../../api/marketReports";
import type { SwingAccount } from "../../api/swingAccount";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/feedback";
import { Field, Input, NativeSelect } from "../../components/ui/form";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { followBuys, followHoldings, planIsAhead, SLOTS, trailAtr } from "./followPlan";
import { swingPlan } from "./swingPlan";

/** Kept in this browser only; never sent anywhere. */
const STORAGE_KEY = "swing-follow-input";
type Currency = "USD" | "KRW";
interface FollowInput { currency: Currency; amount: string; rate: string }
const EMPTY: FollowInput = { currency: "USD", amount: "", rate: "" };

function loadInput(): FollowInput {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<FollowInput> | null;
    if (!value) return EMPTY;
    return { currency: value.currency === "KRW" ? "KRW" : "USD", amount: String(value.amount ?? ""), rate: String(value.rate ?? "") };
  } catch {
    return EMPTY;
  }
}

function saveInput(value: FollowInput) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Storage may be off (private mode); the calculator still works for this visit.
  }
}

const number = (text: string) => {
  const value = Number(text.replace(/,/g, ""));
  return Number.isFinite(value) && value > 0 ? value : null;
};
const money = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const price = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The account's capital in dollars from the input, or null while incomplete. */
export function capitalUsd(input: FollowInput): number | null {
  const amount = number(input.amount);
  if (amount === null) return null;
  if (input.currency === "USD") return amount;
  const rate = number(input.rate);
  return rate === null ? null : amount / rate;
}

function Buys({ account, report, capital }: { account: SwingAccount; report: MarketReportBundle; capital: number }) {
  const plan = swingPlan(report);
  if (!planIsAhead(plan, account)) {
    return <p className="m-0 text-sm text-muted-foreground">미국장 {account.sessions.at(-1)} 매수는 계좌가 이미 마쳤습니다. 다음 매매 리포트가 나오면 다음 거래일 매수가 여기에 표시됩니다.</p>;
  }
  const state = String(report.summary.state?.state ?? "") || null;
  const buys = followBuys(plan, account, capital, state);
  const size = `×${buys.multiplier.toFixed(2).replace(/\.?0+$/, "")}`;
  return (
    <div className="grid gap-2">
      <p className="m-0 text-sm">
        미국장 <strong>{plan.tradeDate}</strong> 장 시작에 삽니다 · {plan.phase ?? "국면 자료 없음"} · 종목당 <strong>{money(buys.amount)}</strong>
        <span className="text-muted-foreground"> (내 자금 ÷ {SLOTS} × {size}{buys.boost > 1 ? `, 계좌의 비중 확대 ×${buys.boost} 포함` : ""})</span>
      </p>
      {buys.items.length === 0
        ? <p className="m-0 text-sm text-muted-foreground">이 거래일의 매수 후보가 없습니다.</p>
        : (
          <Table minWidth={720} stack>
            <THead><Tr><Th>종목</Th><Th className="text-right">기준가</Th><Th className="text-right">살 수량(약)</Th><Th className="text-right">손절 주문</Th><Th className="text-right">1차 익절(절반)</Th><Th>비고</Th></Tr></THead>
            <TBody>{buys.items.map((item) => (
              <Tr key={item.ticker}>
                <Td><strong>{item.ticker}</strong> <span className="text-xs text-muted-foreground">{item.name} · {item.setup}</span></Td>
                <Td className="text-right tabular-nums">{price(item.reference)}</Td>
                <Td className="text-right tabular-nums">{item.skip ? "—" : `${item.shares}주`}</Td>
                <Td className="text-right tabular-nums text-destructive">{price(item.stop)}</Td>
                <Td className="text-right tabular-nums text-success">{price(item.target1)}</Td>
                <Td className="whitespace-normal text-xs">{item.skip ? <Badge variant="default">{item.skip}</Badge> : <Badge variant="buy">매수</Badge>}</Td>
              </Tr>
            ))}</TBody>
          </Table>
        )}
      <p className="m-0 text-xs text-muted-foreground">
        수량은 리포트 기준가로 셈한 값입니다. 장 시작 가격으로 다시 나누고, 시가가 손절가 이하이거나 1차 익절가 이상이면 계좌처럼 사지 않습니다.
      </p>
    </div>
  );
}

function Holdings({ account, capital, phase }: { account: SwingAccount; capital: number; phase: string | null }) {
  const rows = followHoldings(account, capital, phase);
  if (!rows.length) return <p className="m-0 text-sm text-muted-foreground">계좌에 보유 종목이 없습니다. 다음 매수부터 따라가면 됩니다.</p>;
  return (
    <Table minWidth={760} stack>
      <THead><Tr><Th>종목</Th><Th className="text-right">내 수량</Th><Th>처음 시작할 때</Th><Th>들고 있다면 걸어 둘 주문 · 확인</Th></Tr></THead>
      <TBody>{rows.map((row) => (
        <Tr key={row.ticker}>
          <Td><strong>{row.ticker}</strong> <span className="text-xs text-muted-foreground">{row.name}</span></Td>
          <Td className="text-right tabular-nums">{row.shares}주</Td>
          <Td className="whitespace-normal"><Badge variant={row.join ? "buy" : "default"}>{row.reason}</Badge></Td>
          <Td className="whitespace-normal"><ul className="m-0 list-disc grid gap-0.5 pl-4 text-xs">{row.orders.map((order) => <li key={order}>{order}</li>)}</ul></Td>
        </Tr>
      ))}</TBody>
    </Table>
  );
}

/** Scales the account's next buys and current holdings to the reader's own money. */
export default function FollowCard({ account, report }: { account: SwingAccount; report: MarketReportBundle | null }) {
  const [input, setInput] = useState<FollowInput>(loadInput);
  const update = (patch: Partial<FollowInput>) => setInput((current) => {
    const next = { ...current, ...patch };
    saveInput(next);
    return next;
  });
  const capital = capitalUsd(input);
  const phase = report ? swingPlan(report).phase : null;
  return (
    <Card variant="panel" className="flex flex-col gap-3">
      <CardHeader className="mb-0"><CardTitle>따라 하기 계산기</CardTitle>
        <CardDescription>
          내 투자금을 넣으면 계좌와 같은 비율로 살 수량과 걸어 둘 주문을 계산합니다. 계좌는 ${account.initialCash.toLocaleString("en-US")}로 시작해
          종목당 초기 자금의 1/{SLOTS} × 그날 진입 규모만큼 삽니다. 입력값은 이 브라우저에만 저장됩니다.
        </CardDescription></CardHeader>
      <div className="flex flex-wrap items-end gap-3">
        <Field className="w-28">통화<NativeSelect aria-label="통화" value={input.currency} onChange={(event) => update({ currency: event.target.value === "KRW" ? "KRW" : "USD" })}>
          <option value="USD">달러</option><option value="KRW">원</option>
        </NativeSelect></Field>
        <Field className="w-44">투자금<Input aria-label="투자금" inputMode="decimal" placeholder={input.currency === "USD" ? "예: 10000" : "예: 10000000"} value={input.amount} onChange={(event) => update({ amount: event.target.value })} /></Field>
        {input.currency === "KRW" && (
          <Field className="w-36">환율(원/달러)<Input aria-label="환율" inputMode="decimal" placeholder="예: 1400" value={input.rate} onChange={(event) => update({ rate: event.target.value })} /></Field>
        )}
        {capital !== null && <p className="m-0 pb-2 text-sm text-muted-foreground">계산 기준 {money(capital)} · 계좌의 {(capital / account.initialCash).toFixed(2)}배</p>}
      </div>
      {capital === null
        ? <p className="m-0 text-sm text-muted-foreground">투자금{input.currency === "KRW" ? "과 환율" : ""}을 넣으면 계산합니다.</p>
        : <>
          <h3 className="m-0 text-sm font-semibold">1. 다음 거래일에 살 종목</h3>
          {report ? <Buys account={account} report={report} capital={capital} /> : <p className="m-0 text-sm text-muted-foreground">매매 리포트를 불러오는 중이거나 불러오지 못했습니다.</p>}
          <h3 className="m-0 text-sm font-semibold">2. 계좌가 지금 들고 있는 종목</h3>
          <Holdings account={account} capital={capital} phase={phase} />
        </>}
      <ol className="m-0 list-decimal grid gap-1 pl-5 text-sm">
        <li>처음 한 번: 2번 표에서 "지금 따라 사도 됨"인 종목만 내 수량만큼 사고, 손절 주문과 1차 익절 지정가(절반)를 걸어 둡니다.</li>
        <li>거래일마다: 1번 표의 종목을 장 시작에 사고 같은 주문을 겁니다. 2번 표의 주문도 다시 확인합니다.</li>
        <li>1차 익절 뒤 남은 절반은 종가가 최고 종가 −{trailAtr(null)} ATR(추세 상승 국면은 −{trailAtr("추세 상승")} ATR) 아래로 내려오면 팝니다. 이 손절가는 날마다 올라가므로 직접 고쳐야 합니다.</li>
        <li>10거래일 안에 1차 익절가에 못 닿은 종목과 20거래일이 된 종목은 그날 종가에 팝니다.</li>
      </ol>
      <p className="m-0 text-xs text-muted-foreground">
        정해진 규칙을 내 금액으로 옮긴 계산이며 매수·매도 추천이 아닙니다. 체결 가격, 환전 비용, 세금 때문에 결과는 계좌와 달라질 수 있습니다.
      </p>
    </Card>
  );
}
