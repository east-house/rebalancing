import { useMemo, useState, type ReactNode } from "react";

import { Link } from "../../app/navigation";
import { CALCULATOR_META, type CalculatorKind } from "../../app/routes";
import AdSlot from "../../components/AdSlot";
import PageNotes from "../../components/PageNotes";
import AppShell, { PageHeader } from "../../components/AppShell";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Field, Input, NativeSelect } from "../../components/ui/form";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { signedPct, toneClass, won } from "../../lib/format";
import { cn } from "../../lib/utils";
import { dcaSchedule, dividendSchedule, fxReturn } from "./calculators";
import { toolScene, ToolsSidebar } from "./ToolsPage";

const n = (value: string) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; };

function NumberField({ label, value, onChange, suffix, step = "any" }: { label: string; value: string; onChange: (value: string) => void; suffix?: string; step?: string }) {
  return <Field>{label}<span className="relative"><Input aria-label={label} type="number" inputMode="decimal" step={step} value={value} onChange={(e) => onChange(e.target.value)} className={cn(suffix && "pr-12")} />
    {suffix && <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span>}</span></Field>;
}

function Stat({ label, value, tone, strong }: { label: string; value: ReactNode; tone?: string; strong?: boolean }) {
  return <div className={cn("flex min-w-0 flex-col gap-1 rounded-lg border bg-card p-4", strong && "border-primary bg-primary text-primary-foreground")}>
    <span className={cn("text-xs", strong ? "opacity-80" : "text-muted-foreground")}>{label}</span><strong className={cn("text-lg tabular-nums", tone)}>{value}</strong></div>;
}

function Dca() {
  const [initial, setInitial] = useState("0"), [monthly, setMonthly] = useState("500000"), [years, setYears] = useState("10"), [rate, setRate] = useState("7");
  const rows = useMemo(() => dcaSchedule({ initial: n(initial), monthly: n(monthly), years: Math.min(60, n(years)), annualReturn: n(rate) / 100 }), [initial, monthly, years, rate]);
  const last = rows.at(-1);
  return <>
    <Card><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <NumberField label="처음 투자금" value={initial} onChange={setInitial} suffix="원" />
      <NumberField label="매월 적립금" value={monthly} onChange={setMonthly} suffix="원" />
      <NumberField label="투자 기간" value={years} onChange={setYears} suffix="년" step="1" />
      <NumberField label="연 수익률 가정" value={rate} onChange={setRate} suffix="%" />
    </div></Card>
    {last && <section aria-label="계산 결과" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Stat strong label={`${last.year}년 후 평가금`} value={won(last.value)} /><Stat label="투자 원금" value={won(last.principal)} /><Stat label="수익" value={won(last.gain)} tone={toneClass(last.gain)} />
    </section>}
    <Card><CardHeader><CardTitle>연도별 평가금</CardTitle><CardDescription>매월 초 적립, 연 수익률을 월 복리로 환산해 계산합니다. 세금·수수료는 빼지 않았습니다.</CardDescription></CardHeader>
      <Table minWidth={480} stack><THead><Tr><Th>연차</Th><Th className="text-right">원금</Th><Th className="text-right">평가금</Th><Th className="text-right">수익</Th><Th className="text-right">수익률</Th></Tr></THead>
        <TBody>{rows.map((row) => <Tr key={row.year}><Td>{row.year}년</Td><Td className="text-right">{won(row.principal)}</Td><Td className="text-right">{won(row.value)}</Td><Td className={cn("text-right", toneClass(row.gain))}>{won(row.gain)}</Td><Td className="text-right">{row.principal > 0 ? signedPct(row.gain / row.principal) : "—"}</Td></Tr>)}</TBody></Table>
    </Card>
  </>;
}

function Dividend() {
  const [investment, setInvestment] = useState("10000000"), [yieldRate, setYield] = useState("3.5"), [growth, setGrowth] = useState("5"), [price, setPrice] = useState("4");
  const [tax, setTax] = useState("15"), [years, setYears] = useState("10"), [reinvest, setReinvest] = useState("yes");
  const rows = useMemo(() => dividendSchedule({ investment: n(investment), yieldRate: n(yieldRate) / 100, dividendGrowth: n(growth) / 100, priceGrowth: n(price) / 100, taxRate: n(tax) / 100, years: Math.min(60, n(years)), reinvest: reinvest === "yes" }), [investment, yieldRate, growth, price, tax, years, reinvest]);
  const last = rows.at(-1);
  return <>
    <Card><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <NumberField label="투자금" value={investment} onChange={setInvestment} suffix="원" />
      <NumberField label="현재 배당수익률" value={yieldRate} onChange={setYield} suffix="%" />
      <NumberField label="연 배당 성장률" value={growth} onChange={setGrowth} suffix="%" />
      <NumberField label="연 주가 상승률" value={price} onChange={setPrice} suffix="%" />
      <NumberField label="배당 원천징수 세율" value={tax} onChange={setTax} suffix="%" />
      <NumberField label="기간" value={years} onChange={setYears} suffix="년" step="1" />
      <Field>배당 재투자<NativeSelect aria-label="배당 재투자" value={reinvest} onChange={(e) => setReinvest(e.target.value)}><option value="yes">세후 배당을 다시 투자</option><option value="no">배당을 현금으로 받음</option></NativeSelect></Field>
    </div></Card>
    {last && <section aria-label="계산 결과" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Stat strong label={`${last.year}년차 세후 배당`} value={won(last.netDividend)} /><Stat label="누적 세후 배당" value={won(last.cumulativeNet)} /><Stat label={`${last.year}년 후 평가금`} value={won(last.value)} />
    </section>}
    <Card><CardHeader><CardTitle>연도별 배당</CardTitle><CardDescription>배당은 매년 말 한 번 지급된다고 단순화했습니다. 미국 주식 배당은 보통 15%가 원천징수됩니다. 금융소득 종합과세와 환율 변화는 반영하지 않습니다.</CardDescription></CardHeader>
      <Table minWidth={560} stack><THead><Tr><Th>연차</Th><Th className="text-right">세전 배당</Th><Th className="text-right">세후 배당</Th><Th className="text-right">누적 세후</Th><Th className="text-right">원금 대비 배당률</Th><Th className="text-right">평가금</Th></Tr></THead>
        <TBody>{rows.map((row) => <Tr key={row.year}><Td>{row.year}년</Td><Td className="text-right">{won(row.grossDividend)}</Td><Td className="text-right">{won(row.netDividend)}</Td><Td className="text-right">{won(row.cumulativeNet)}</Td><Td className="text-right">{signedPct(row.yieldOnCost, 2).replace("+", "")}</Td><Td className="text-right">{won(row.value)}</Td></Tr>)}</TBody></Table>
    </Card>
  </>;
}

function FxReturn() {
  const [buyPrice, setBuyPrice] = useState("100"), [currentPrice, setCurrentPrice] = useState("110"), [quantity, setQuantity] = useState("10");
  const [buyRate, setBuyRate] = useState("1300"), [currentRate, setCurrentRate] = useState("1400");
  const result = useMemo(() => fxReturn({ buyPrice: n(buyPrice), currentPrice: n(currentPrice), quantity: n(quantity), buyRate: n(buyRate), currentRate: n(currentRate) }), [buyPrice, currentPrice, quantity, buyRate, currentRate]);
  return <>
    <Card><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <NumberField label="매수 단가" value={buyPrice} onChange={setBuyPrice} suffix="USD" />
      <NumberField label="현재 주가" value={currentPrice} onChange={setCurrentPrice} suffix="USD" />
      <NumberField label="수량" value={quantity} onChange={setQuantity} suffix="주" />
      <NumberField label="매수 시 환율" value={buyRate} onChange={setBuyRate} suffix="원/$" />
      <NumberField label="현재 환율" value={currentRate} onChange={setCurrentRate} suffix="원/$" />
    </div></Card>
    {result ? <>
      <section aria-label="계산 결과" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat strong label="원화 기준 수익률" value={signedPct(result.krwReturn, 2)} />
        <Stat label="달러 기준 주가 수익률" value={signedPct(result.stockReturn, 2)} tone={toneClass(result.stockReturn)} />
        <Stat label="환율 변화" value={signedPct(result.fxReturn, 2)} tone={toneClass(result.fxReturn)} />
        <Stat label="원화 손익" value={won(result.profitKrw)} tone={toneClass(result.profitKrw)} />
      </section>
      <Card><CardHeader><CardTitle>원화 손익 나눠 보기</CardTitle><CardDescription>주가 효과는 매수 환율로, 환율 효과는 현재 달러 평가금으로 계산해 두 값의 합이 원화 손익과 같습니다. 수수료·세금은 반영하지 않습니다.</CardDescription></CardHeader>
        <Table minWidth={0}><TBody>
          <Tr><Td>매수 원금</Td><Td className="text-right">{won(result.costKrw)}</Td></Tr>
          <Tr><Td>현재 원화 평가금</Td><Td className="text-right">{won(result.valueKrw)}</Td></Tr>
          <Tr><Td>주가 변화로 생긴 손익</Td><Td className={cn("text-right", toneClass(result.priceEffectKrw))}>{won(result.priceEffectKrw)}</Td></Tr>
          <Tr><Td>환율 변화로 생긴 손익</Td><Td className={cn("text-right", toneClass(result.fxEffectKrw))}>{won(result.fxEffectKrw)}</Td></Tr>
        </TBody></Table>
      </Card>
    </> : <p className="m-0 text-sm text-muted-foreground">매수 단가, 수량, 환율은 0보다 커야 합니다.</p>}
  </>;
}

const BODY: Record<CalculatorKind, () => ReactNode> = { dca: Dca, dividend: Dividend, "fx-return": FxReturn };
const GUIDE: Record<CalculatorKind, { href: string; label: string }> = {
  dca: { href: "/guide/dca-basics", label: "적립식 투자의 원리" },
  dividend: { href: "/guide/us-stock-tax-fx", label: "미국 주식 투자의 세금과 환율 기초" },
  "fx-return": { href: "/guide/us-stock-tax-fx", label: "미국 주식 투자의 세금과 환율 기초" },
};

export default function CalculatorPage({ kind }: { kind: CalculatorKind }) {
  const meta = CALCULATOR_META[kind];
  const Body = BODY[kind];
  return (
    <AppShell current="tools" footerNote={meta.name} sidebar={<ToolsSidebar />}>
      <PageHeader scene={toolScene(`/tools/${kind}`)} eyebrow={<Link href="/tools" className="no-underline">투자 도구</Link>} title={meta.name} description={meta.description} />
      <Body />
      <PageNotes kind={kind} />
      <AdSlot />
      <p className="m-0 text-sm text-muted-foreground">계산 결과는 입력한 가정에 따른 참고값이며 미래 수익을 보장하지 않습니다. 원리는 <Link href={GUIDE[kind].href}>{GUIDE[kind].label}</Link>에서 설명합니다.</p>
    </AppShell>
  );
}
