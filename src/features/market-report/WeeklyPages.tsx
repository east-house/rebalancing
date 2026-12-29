import { Link } from "../../app/navigation";
import AdSlot from "../../components/AdSlot";
import AppShell, { PageHeader } from "../../components/AppShell";
import SectionSidebar from "../../components/SectionSidebar";
import { Card, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert } from "../../components/ui/feedback";
import { findWeeklyRecap, WEEKLY_RECAPS, type WeeklyRecap } from "../../content/weeklyRecaps";
import MarketTabs from "./MarketTabs";

const NOTE = "한 주 동안의 데일리 리포트 수치를 정리한 글이며 매수·매도 추천이 아닙니다.";

function WeeklySidebar() {
  return <SectionSidebar label="주간 정리" groups={[
    { items: [{ href: "/market/weekly", label: "전체 주간 정리" }, { href: "/market", label: "최신 데일리 리포트" }] },
    { title: "주간 정리", items: WEEKLY_RECAPS.map((recap) => ({ href: `/market/weekly/${recap.week}`, label: recap.title.split(" — ")[0] })) },
  ]} />;
}

export function WeeklyIndexPage() {
  return (
    <AppShell current="market" footerNote="미국 시장 주간 정리" sidebar={<WeeklySidebar />}>
      <MarketTabs current="weekly" />
      <PageHeader scene="lookout" title="주간 정리" description="한 주의 데일리 리포트를 묶어 지수·시장 폭·위험 수준과 섹터·테마 순위가 어떻게 바뀌었는지 정리합니다. 주는 미국장 거래일(월~금) 기준입니다." />
      <div className="flex flex-col gap-3">
        {WEEKLY_RECAPS.map((recap) => (
          <Link key={recap.week} href={`/market/weekly/${recap.week}`} className="flex flex-col gap-1 rounded-lg border bg-card p-4 text-foreground no-underline hover:border-primary">
            <span className="text-xs text-muted-foreground">{recap.period}</span>
            <strong className="text-base">{recap.title}</strong>
            <span className="text-sm text-muted-foreground">{recap.description}</span>
          </Link>
        ))}
      </div>
      <p className="m-0 text-xs text-muted-foreground">{NOTE}</p>
    </AppShell>
  );
}

function Numbers({ recap }: { recap: WeeklyRecap }) {
  return (
    <dl className="m-0 grid grid-cols-1 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 lg:grid-cols-3">
      {recap.numbers.map((item) => (
        <div key={item.label} className="flex flex-col gap-1 bg-card p-3">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className="m-0 text-sm font-semibold">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Article({ recap }: { recap: WeeklyRecap }) {
  return (
    <article className="flex flex-col gap-6">
      {recap.sections.map((section, index) => (
        <section key={section.heading} className="flex flex-col gap-3">
          <h2 className="m-0 text-lg font-bold tracking-tight">{section.heading}</h2>
          {section.paragraphs.map((paragraph) => <p key={paragraph.slice(0, 40)} className="m-0 text-base leading-7 text-subtle-foreground">{paragraph}</p>)}
          {section.bullets && <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-base leading-7 text-subtle-foreground">{section.bullets.map((bullet) => <li key={bullet.slice(0, 40)}>{bullet}</li>)}</ul>}
          {index === 1 && <AdSlot />}
        </section>
      ))}
    </article>
  );
}

/** Newer / older week, so a reader can walk through the weeks in order. */
function WeekSequence({ week }: { week: string }) {
  const index = WEEKLY_RECAPS.findIndex((recap) => recap.week === week);
  const newer = index > 0 ? WEEKLY_RECAPS[index - 1] : undefined;
  const older = index >= 0 && index < WEEKLY_RECAPS.length - 1 ? WEEKLY_RECAPS[index + 1] : undefined;
  if (!newer && !older) return null;
  const item = "flex flex-1 flex-col gap-1 rounded-lg border bg-card p-4 text-foreground no-underline hover:border-primary";
  return <nav aria-label="이전·다음 주간 정리" className="flex flex-col gap-3 sm:flex-row">
    {older && <Link href={`/market/weekly/${older.week}`} className={item}><span className="text-xs text-muted-foreground">← 지난주</span><strong className="text-sm">{older.title}</strong></Link>}
    {newer && <Link href={`/market/weekly/${newer.week}`} className={`${item} sm:text-right`}><span className="text-xs text-muted-foreground">다음 주 →</span><strong className="text-sm">{newer.title}</strong></Link>}
  </nav>;
}

export function WeeklyPage({ week }: { week: string }) {
  const recap = findWeeklyRecap(week);
  return (
    <AppShell current="market" footerNote="미국 시장 주간 정리" sidebar={<WeeklySidebar />}>
      <MarketTabs current="weekly" />
      {recap ? <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <PageHeader scene="lookout" eyebrow={<Link href="/market/weekly" className="no-underline">주간 정리 · {recap.period}</Link>} title={recap.title} description={recap.description} />
        <p className="m-0 text-xs text-muted-foreground">작성 {recap.updated} · {NOTE}</p>
        <Numbers recap={recap} />
        <Article recap={recap} />
        <Card><CardHeader><CardTitle>이 주의 데일리 리포트</CardTitle></CardHeader>
          <ul className="m-0 flex flex-wrap gap-x-4 gap-y-1 pl-0 text-sm list-none">{recap.reports.map((date) => <li key={date}><Link href={`/market/${date}`}>{date} 리포트</Link></li>)}</ul>
          <p className="m-0 mt-2 text-xs text-muted-foreground">날짜는 한국 보고일이며, 각 리포트는 그 전에 마감한 가장 최근 미국장의 종가를 담습니다.</p></Card>
        <WeekSequence week={recap.week} />
      </div> : <Alert variant="warning">찾는 주간 정리가 없습니다. <Link href="/market/weekly">주간 정리 목록</Link>을 확인하세요.</Alert>}
    </AppShell>
  );
}
