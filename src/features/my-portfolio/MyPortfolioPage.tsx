import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Download, Plus, ShieldCheck, Trash2, Upload, Wallet } from "lucide-react";

import { Link } from "../../app/navigation";
import AppShell, { PageHeader } from "../../components/AppShell";
import { Button } from "../../components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert, Badge } from "../../components/ui/feedback";
import { Field, Input } from "../../components/ui/form";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { useLatestMarketReport } from "../market-report/useLatestMarketReport";
import { ToolsSidebar } from "../tools/ToolsPage";
import { useI1Reports } from "../trading/I1SignalCard";
import { holdingCheck, portfolioNotes } from "./checks";
import PortfolioTabs from "./PortfolioTabs";
import {
  addHolding, loadState, parseCsv, parseHolding, removeHolding, saveState, setManualPrice, toCsv, type PortfolioState,
} from "./holdings";
import { useHistories, useLatestQuotes } from "./usePortfolioData";
import { valuePortfolio } from "./valuation";

const krw = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;
const native = (value: number, currency: "USD" | "KRW") =>
  currency === "USD" ? `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : krw(value);
const signedPct = (value: number | null) => (value === null ? "—" : `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(1)}%`);
const tone = (value: number | null) => (value === null || value === 0 ? "" : value > 0 ? "text-buy" : "text-sell");

const EMPTY_FORM = { ticker: "", shares: "", avgCost: "", boughtAt: "", note: "" };

/** localStorage, or null where it is missing or blocked (reading the property itself can throw). */
function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function usePortfolioState(): [PortfolioState, (next: PortfolioState) => void, boolean] {
  const [state, setState] = useState<PortfolioState>(() => loadState(browserStorage()));
  const [saved, setSaved] = useState(true);
  const update = (next: PortfolioState) => {
    setState(next);
    setSaved(saveState(next, browserStorage()));
  };
  return [state, update, saved];
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(["﻿", text], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  URL.revokeObjectURL(url);
}

/** ③ 포트폴리오 리포트: the reader's own holdings, valued and checked against the market and trading reports. */
export default function MyPortfolioPage({ now }: { now?: Date }) {
  const [state, update, saved] = usePortfolioState();
  const [form, setForm] = useState(EMPTY_FORM);
  const [message, setMessage] = useState<{ tone: "warning" | "success"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const quotes = useLatestQuotes();
  const histories = useHistories(state.holdings);
  const { report } = useLatestMarketReport(now);
  const i1 = useI1Reports();
  const valuation = useMemo(() => valuePortfolio(state.holdings, quotes.payload, state.cashKrw), [state, quotes.payload]);
  const checks = useMemo(() => valuation.rows.map((row) => holdingCheck(row, histories.get(`${row.holding.market}/${row.holding.ticker}`), report, i1.current)),
    [valuation, histories, report, i1.current]); // eslint-disable-line react-hooks/exhaustive-deps
  const notes = useMemo(() => portfolioNotes(valuation, checks, report), [valuation, checks, report]);
  useEffect(() => { if (!saved) setMessage({ tone: "warning", text: "이 브라우저에 저장하지 못했습니다(개인정보 보호 모드 등). 화면을 닫으면 입력이 사라집니다." }); }, [saved]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseHolding(form);
    if ("error" in parsed) { setMessage({ tone: "warning", text: parsed.error }); return; }
    update({ ...state, holdings: addHolding(state.holdings, parsed.holding) });
    setForm(EMPTY_FORM);
    setMessage(null);
  };
  const importCsv = async (file: File | undefined) => {
    if (!file) return;
    const result = parseCsv(await file.text());
    if (fileRef.current) fileRef.current.value = "";
    if (!result.holdings.length) { setMessage({ tone: "warning", text: result.errors.map((error) => `${error.line}행: ${error.reason}`).join(" / ") || "가져올 행이 없습니다." }); return; }
    const merged = result.holdings.reduce(addHolding, state.holdings);
    update({ ...state, holdings: merged });
    setMessage({
      tone: result.errors.length ? "warning" : "success",
      text: `${result.holdings.length}개 종목을 가져왔습니다.${result.errors.length ? ` 건너뛴 행: ${result.errors.map((error) => `${error.line}행(${error.reason})`).join(", ")}` : ""}`,
    });
  };

  return (
    <AppShell current="tools" sidebar={<ToolsSidebar />} footerNote="보유 내역은 이 브라우저에만 저장됩니다">
      <PortfolioTabs current="mine" />
      <PageHeader eyebrow="투자 도구 · 포트폴리오 리포트" title="내 포트폴리오 점검"
        description={<>보유 종목의 평가손익·비중과 추세·실적 일정·시장 국면을 함께 점검합니다. 시장 대응 조건은 <Link href="/trading">매매 리포트</Link>, 전략별 가상계좌는 <Link href="/portfolio-report">전략 모의계좌</Link> 탭에서 봅니다.</>} />
      <Alert variant="primary"><ShieldCheck />보유 내역은 이 브라우저(localStorage)에만 저장되며 서버로 전송되지 않습니다. 다른 기기에서 보려면 CSV로 내보내 가져오세요.</Alert>
      {message && <Alert variant={message.tone} role="status">{message.text}</Alert>}

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Plus className="size-4 text-primary" />보유 종목 입력</CardTitle>
          <CardDescription>미국 종목은 티커(예: AAPL)와 달러 평균단가, 한국 종목은 6자리 코드(예: 005930)와 원화 평균단가를 입력합니다. 같은 종목을 다시 입력하면 평균단가를 합쳐 계산합니다.</CardDescription></CardHeader>
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-6">
          <Field>티커<Input value={form.ticker} onChange={(event) => setForm({ ...form, ticker: event.target.value })} placeholder="AAPL" required /></Field>
          <Field>수량<Input value={form.shares} onChange={(event) => setForm({ ...form, shares: event.target.value })} inputMode="decimal" required /></Field>
          <Field>평균단가<Input value={form.avgCost} onChange={(event) => setForm({ ...form, avgCost: event.target.value })} inputMode="decimal" required /></Field>
          <Field>매수일(선택)<Input type="date" value={form.boughtAt} onChange={(event) => setForm({ ...form, boughtAt: event.target.value })} /></Field>
          <Field>메모(선택)<Input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} maxLength={80} /></Field>
          <div className="flex items-end"><Button type="submit" className="w-full">추가</Button></div>
        </form>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <Field className="w-48">현금(원, 선택)<Input inputMode="numeric" value={state.cashKrw ? String(state.cashKrw) : ""} onChange={(event) => {
            const value = Number(event.target.value.replace(/,/g, ""));
            update({ ...state, cashKrw: Number.isFinite(value) && value > 0 ? value : 0 });
          }} /></Field>
          <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}><Upload />CSV 가져오기</Button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" aria-label="CSV 파일 선택" onChange={(event) => void importCsv(event.target.files?.[0])} />
          <Button type="button" variant="outline" disabled={!state.holdings.length} onClick={() => download("my-portfolio.csv", toCsv(state.holdings))}><Download />CSV 내보내기</Button>
          <small className="text-xs text-muted-foreground">CSV 열: ticker, market(US/KR, 비워도 됨), shares, avg_cost, bought_at, note</small>
        </div>
      </Card>

      {state.holdings.length > 0 && <>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Wallet className="size-4 text-primary" />평가 요약</CardTitle>
            <CardDescription>{quotes.error ? `시세 오류: ${quotes.error}` : valuation.fxDate ? `최근 종가 기준 · USD/KRW ${valuation.usdKrw?.toLocaleString("ko-KR")}(${valuation.fxDate})` : "시세를 불러오는 중입니다."}</CardDescription></CardHeader>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div><dt className="text-xs text-muted-foreground">주식 평가금액</dt><dd className="m-0 text-lg font-semibold">{krw(valuation.totalKrw)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">현금</dt><dd className="m-0 text-lg font-semibold">{state.cashKrw ? krw(state.cashKrw) : "입력 안 함"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">주식 비중</dt><dd className="m-0 text-lg font-semibold">{state.cashKrw && valuation.equityShare !== null ? `${(valuation.equityShare * 100).toFixed(1)}%` : "—"}</dd></div>
          </dl>
          {notes.length > 0 && <ul className="m-0 mt-4 grid list-none gap-1.5 p-0 text-sm">
            {notes.map((note) => <li key={note.text}><Badge variant={note.tone === "warn" ? "warning" : "default"} className="mr-2">{note.tone === "warn" ? "점검" : "참고"}</Badge>{note.text}</li>)}
          </ul>}
        </Card>

        <Card>
          <CardHeader><CardTitle>보유 종목</CardTitle>
            <CardDescription>추세는 종목의 최근 약 1년 종가로 20·50·200일선 위치를 판정합니다. 점검 항목은 확인할 조건이며 매도 지시가 아닙니다.</CardDescription></CardHeader>
          <Table minWidth={1100}>
            <THead><Tr><Th>종목</Th><Th className="text-right">수량</Th><Th className="text-right">평균단가</Th><Th className="text-right">현재가</Th><Th className="text-right">평가금액</Th><Th className="text-right">손익</Th><Th className="text-right">비중</Th><Th>추세</Th><Th>점검</Th><Th /></Tr></THead>
            <TBody>
              {valuation.rows.map((row, index) => {
                const check = checks[index];
                const { ticker, market } = row.holding;
                return (
                  <Tr key={`${market}-${ticker}`}>
                    <Td>{market === "US" ? <Link href={`/stocks/${encodeURIComponent(ticker)}`}><strong>{ticker}</strong></Link> : <strong>{ticker}</strong>}<small className="block text-xs text-muted-foreground">{row.name}{row.holding.note ? ` · ${row.holding.note}` : ""}</small></Td>
                    <Td className="text-right tabular-nums">{row.holding.shares.toLocaleString("en-US")}</Td>
                    <Td className="text-right tabular-nums">{native(row.holding.avgCost, row.currency)}</Td>
                    <Td className="text-right tabular-nums">
                      {row.price !== null ? <>{native(row.price, row.currency)}<small className="block text-xs text-muted-foreground">{row.priceSource}{row.priceDate ? ` ${row.priceDate}` : ""}</small></> : (
                        <Input aria-label={`${ticker} 현재가 직접 입력`} inputMode="decimal" className="h-8 w-28 text-sm" placeholder="가격 입력" onBlur={(event) => {
                          const value = Number(event.target.value.replace(/,/g, ""));
                          if (value > 0) update({ ...state, holdings: setManualPrice(state.holdings, ticker, market, value) });
                        }} />
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">{row.value !== null ? native(row.value, row.currency) : "—"}</Td>
                    <Td className={`text-right tabular-nums ${tone(row.pnl)}`}>{row.pnl !== null ? native(row.pnl, row.currency) : "—"}<small className="block text-xs">{signedPct(row.returnRate)}</small></Td>
                    <Td className="text-right tabular-nums">{row.weight !== null ? `${(row.weight * 100).toFixed(1)}%` : "—"}</Td>
                    <Td>{check.trend}</Td>
                    <Td className="whitespace-normal">
                      {check.notes.length ? check.notes.map((note) => <Badge key={note.text} variant={note.tone === "warn" ? "warning" : "primary"} className="mr-1 mb-1 whitespace-normal text-left">{note.text}</Badge>) : "—"}
                    </Td>
                    <Td><Button type="button" variant="ghost" size="icon" aria-label={`${ticker} 삭제`} onClick={() => update({ ...state, holdings: removeHolding(state.holdings, ticker, market) })}><Trash2 /></Button></Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      </>}
      {state.holdings.length === 0 && <p className="m-0 text-sm text-muted-foreground">아직 입력한 보유 종목이 없습니다. 위에서 직접 입력하거나 CSV를 가져오세요.</p>}
    </AppShell>
  );
}
