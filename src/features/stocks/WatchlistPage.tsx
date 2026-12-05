import { useState, type FormEvent } from "react";
import { X } from "lucide-react";

import { Link } from "../../app/navigation";
import AppShell, { PageHeader } from "../../components/AppShell";
import StocksSidebar from "./StocksSidebar";
import { Button } from "../../components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert } from "../../components/ui/feedback";
import { Field, Input } from "../../components/ui/form";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { signedPct, toneClass } from "../../lib/format";
import { useSiteSnapshot } from "./useSiteSnapshot";
import { toggleWatch, useWatchlist } from "./watchlist";

export default function WatchlistPage() {
  const { snapshot, error } = useSiteSnapshot();
  const watchlist = useWatchlist();
  const [ticker, setTicker] = useState("");
  const [message, setMessage] = useState("");
  const add = (event: FormEvent) => {
    event.preventDefault();
    const value = ticker.trim().toUpperCase();
    if (!value) return;
    if (snapshot && !snapshot.instruments.some((item) => item.ticker === value)) { setMessage(`${value}는 최근 리포트 기록에 없는 종목입니다.`); return; }
    if (!watchlist.includes(value)) toggleWatch(value);
    setTicker(""); setMessage("");
  };
  return (
    <AppShell current="themes" footerNote="이 브라우저에만 저장되는 관심 종목" sidebar={<StocksSidebar />}>
      <PageHeader eyebrow="테마 및 섹터" title="관심 종목" description="관심 종목은 이 브라우저에만 저장됩니다. 종목 페이지의 '관심 종목 추가' 버튼이나 아래 입력칸으로 추가하세요." />
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      <Card className="flex flex-col gap-3">
        <form onSubmit={add} className="flex flex-wrap items-end gap-3">
          <Field className="w-full sm:w-56">티커<Input aria-label="티커" value={ticker} onChange={(e) => setTicker(e.target.value)} placeholder="예: AMD" /></Field>
          <Button type="submit" variant="outline">추가</Button>
        </form>
        {message && <Alert variant="warning">{message}</Alert>}
      </Card>
      <Card>
        <CardHeader><CardTitle>저장한 종목 {watchlist.length}개</CardTitle>{snapshot && <CardDescription>최신 {snapshot.latestReportDate} 보고일까지의 리포트 기록 기준</CardDescription>}</CardHeader>
        {watchlist.length === 0 ? <p className="m-0 text-sm text-muted-foreground">아직 저장한 종목이 없습니다. <Link href="/stocks">종목 목록</Link>에서 찾아보세요.</p> :
          <Table minWidth={640} stack>
            <THead><Tr><Th>종목</Th><Th>최근 기록</Th><Th className="text-right">20일 수익률</Th><Th>추세 국면</Th><Th><span className="sr-only">삭제</span></Th></Tr></THead>
            <TBody>{watchlist.map((code) => {
              const item = snapshot?.instruments.find((entry) => entry.ticker === code);
              const lead = item?.leaderships[0], quote = item?.quotes[0];
              const latest = lead ?? quote;
              return <Tr key={code}>
                <Td><Link href={`/stocks/${encodeURIComponent(code)}`} className="font-semibold">{code}</Link><small>{item?.name ?? ""}</small></Td>
                <Td>{lead ? `${lead.date} · ${lead.group} 대장주` : quote ? `${quote.date} 리포트` : "기록 없음"}</Td>
                <Td className={`text-right ${toneClass(latest?.return20d)}`}>{signedPct(latest?.return20d)}</Td>
                <Td>{latest?.phase ?? "—"}</Td>
                <Td><Button variant="ghost" size="icon" aria-label={`${code} 삭제`} onClick={() => toggleWatch(code)}><X /></Button></Td>
              </Tr>;
            })}</TBody>
          </Table>}
      </Card>
    </AppShell>
  );
}
