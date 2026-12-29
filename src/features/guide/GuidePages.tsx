import { useState } from "react";

import { Link } from "../../app/navigation";
import AdSlot from "../../components/AdSlot";
import AppShell, { PageHeader } from "../../components/AppShell";
import SceneArt from "../../components/SceneArt";
import SectionSidebar from "../../components/SectionSidebar";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert } from "../../components/ui/feedback";
import { Field, Input } from "../../components/ui/form";
import { GLOSSARY, type GlossaryTerm } from "../../content/glossary";
import { guideScene } from "../../content/guideScenes";
import { findGuide, GUIDES, type Guide } from "../../content/guides";

const CATEGORIES = [...new Set(GUIDES.map((guide) => guide.category))];

const sectionId = (index: number) => `section-${index + 1}`;

/** Every guide by category; the open article also lists its own sections. */
function GuideSidebar({ current }: { current?: Guide }) {
  return <SectionSidebar label="투자 가이드" groups={[
    { items: [{ href: "/guide", label: "전체 가이드" }, { href: "/guide/glossary", label: "용어사전" }] },
    ...CATEGORIES.map((category) => ({
      title: category,
      items: GUIDES.filter((guide) => guide.category === category).map((guide) => ({
        href: `/guide/${guide.slug}`,
        label: guide.title,
        children: guide.slug === current?.slug ? guide.sections.map((section, index) => ({ href: `#${sectionId(index)}`, label: section.heading })) : undefined,
      })),
    })),
  ]} />;
}

export function GuideIndexPage() {
  return (
    <AppShell current="guide" footerNote="투자 가이드" sidebar={<GuideSidebar />}>
      <PageHeader scene="map" title="투자 가이드" description="시장 리포트와 투자 도구를 제대로 쓰기 위한 개념을 쉬운 말로 정리했습니다. 특정 종목을 추천하지 않습니다." />
      {CATEGORIES.map((category) => (
        <section key={category} aria-labelledby={`guide-${category}`} className="flex flex-col gap-3">
          <div className="flex items-end justify-between gap-4 overflow-hidden rounded-lg bg-primary-soft pl-4 md:pl-5">
            <h2 id={`guide-${category}`} className="m-0 shrink-0 self-center text-lg font-bold">{category}</h2>
            <SceneArt name={guideScene(category)} className="h-20 w-44 md:h-24 md:w-60" />
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {GUIDES.filter((guide) => guide.category === category).map((guide) => (
              <Link key={guide.slug} href={`/guide/${guide.slug}`} className="flex flex-col gap-1 rounded-lg border bg-card p-4 text-foreground no-underline hover:border-primary">
                <strong className="text-base">{guide.title}</strong><span className="text-sm text-muted-foreground">{guide.description}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
      <Link href="/guide/glossary" className="flex flex-col gap-1 rounded-lg border bg-card p-4 text-foreground no-underline hover:border-primary">
        <strong className="text-base">투자 용어사전</strong><span className="text-sm text-muted-foreground">리포트와 도구에 나오는 용어 {GLOSSARY.length}개를 풀이합니다.</span>
      </Link>
    </AppShell>
  );
}

function Article({ guide }: { guide: Guide }) {
  return (
    <article className="flex flex-col gap-6">
      {guide.sections.map((section, index) => (
        <section key={section.heading} id={sectionId(index)} className="flex flex-col gap-3">
          <h2 className="m-0 text-lg font-bold tracking-tight">{section.heading}</h2>
          {section.paragraphs.map((paragraph) => <p key={paragraph.slice(0, 40)} className="m-0 text-base leading-7 text-subtle-foreground">{paragraph}</p>)}
          {section.bullets && <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-base leading-7 text-subtle-foreground">{section.bullets.map((bullet) => <li key={bullet.slice(0, 40)}>{bullet}</li>)}</ul>}
          {index === 1 && <AdSlot />}
        </section>
      ))}
    </article>
  );
}

/** Previous / next article in reading order, so a visitor can keep reading. */
function GuideSequence({ slug }: { slug: string }) {
  const index = GUIDES.findIndex((entry) => entry.slug === slug);
  const previous = index > 0 ? GUIDES[index - 1] : undefined;
  const next = index >= 0 && index < GUIDES.length - 1 ? GUIDES[index + 1] : undefined;
  if (!previous && !next) return null;
  const item = "flex flex-1 flex-col gap-1 rounded-lg border bg-card p-4 text-foreground no-underline hover:border-primary";
  return <nav aria-label="이전·다음 가이드" className="flex flex-col gap-3 sm:flex-row">
    {previous && <Link href={`/guide/${previous.slug}`} className={item}><span className="text-xs text-muted-foreground">← 이전 글</span><strong className="text-sm">{previous.title}</strong></Link>}
    {next && <Link href={`/guide/${next.slug}`} className={`${item} sm:text-right`}><span className="text-xs text-muted-foreground">다음 글 →</span><strong className="text-sm">{next.title}</strong></Link>}
  </nav>;
}

export function GuidePage({ slug }: { slug: string }) {
  const guide = findGuide(slug);
  return (
    <AppShell current="guide" footerNote="투자 가이드" sidebar={<GuideSidebar current={guide} />}>
      {guide ? <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <PageHeader scene={guideScene(guide.category)} eyebrow={<Link href="/guide" className="no-underline">투자 가이드 · {guide.category}</Link>} title={guide.title} description={guide.description} />
        <p className="m-0 text-xs text-muted-foreground">작성·갱신 {guide.updated} · 정보 제공 목적이며 투자 권유가 아닙니다.</p>
        <Article guide={guide} />
        <Card><CardHeader><CardTitle>함께 보기</CardTitle></CardHeader>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm">{guide.related.map((link) => <li key={link.href}><Link href={link.href}>{link.label}</Link></li>)}</ul></Card>
        <GuideSequence slug={guide.slug} />
      </div> : <Alert variant="warning">찾는 가이드가 없습니다. <Link href="/guide">가이드 목록</Link>을 확인하세요.</Alert>}
    </AppShell>
  );
}

export function GlossaryPage() {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const terms = GLOSSARY.filter((term) => !q || `${term.term} ${term.english ?? ""} ${term.definition}`.toLowerCase().includes(q));
  const groups = [...new Set(GLOSSARY.map((term) => term.group))] as GlossaryTerm["group"][];
  return (
    <AppShell current="guide" footerNote="투자 용어사전" sidebar={<GuideSidebar />}>
      <PageHeader scene="map" eyebrow={<Link href="/guide" className="no-underline">투자 가이드</Link>} title="투자 용어사전" description="시장 리포트와 투자 도구에 나오는 용어를 쉬운 말로 풀이했습니다." />
      <Field className="w-full sm:w-72">용어 검색<Input aria-label="용어 검색" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="예: 이동평균선" /></Field>
      {groups.map((group) => {
        const rows = terms.filter((term) => term.group === group);
        if (!rows.length) return null;
        return <Card key={group}>
          <CardHeader><CardTitle>{group}</CardTitle><CardDescription>{rows.length}개 용어</CardDescription></CardHeader>
          <dl className="m-0 flex flex-col divide-y">
            {rows.map((term) => <div key={term.term} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 md:flex-row md:gap-6">
              <dt className="shrink-0 text-sm font-bold md:w-48">{term.term}{term.english && <span className="ml-1 text-xs font-normal text-muted-foreground">{term.english}</span>}</dt>
              <dd className="m-0 text-sm text-subtle-foreground">{term.definition}</dd>
            </div>)}
          </dl>
        </Card>;
      })}
      {terms.length === 0 && <p className="m-0 text-sm text-muted-foreground">검색 결과가 없습니다.</p>}
    </AppShell>
  );
}
