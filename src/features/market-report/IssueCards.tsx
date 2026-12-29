import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";

import type { MarketReportBundle } from "../../api/marketReports";
import { Button } from "../../components/ui/button";
import { issueCards, type IssueCard, type IssueTone } from "./issueRules";
import { koreanDate } from "./reportFormat";

const TONE: Record<IssueTone, string> = { up: "text-up", down: "text-down", flat: "text-foreground" };
/** Figures beside the main one that fit on the line under the picture. */
const CAPTION_ROWS = 2;

function IssueDialog({ card, onClose }: { card: IssueCard; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="issue-dialog" aria-labelledby="issue-dialog-title" onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="issue-dialog__body">
        <div className="flex items-start justify-between gap-3">
          <h2 id="issue-dialog-title" className="m-0 text-xl font-bold">{card.label} · {card.word}</h2>
          <Button variant="outline" onClick={() => dialog.current?.close()}>닫기</Button>
        </div>
        <dl className="issue-dialog__figures">
          {card.figure && <div><dt>{card.figure.label}</dt><dd className={TONE[card.figure.tone]}>{card.figure.value}</dd></div>}
          {card.rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        {card.interpretation && <p className="m-0 text-sm text-muted-foreground">확인할 점: {card.interpretation}</p>}
        <h3 className="m-0 mt-5 text-base font-bold">관련 뉴스 {card.articles.length}건</h3>
        <ul className="issue-dialog__news">
          {card.articles.map((article) => (
            <li key={article.url || article.title}>
              {article.url
                ? <a href={article.url} target="_blank" rel="noopener noreferrer">{article.title} <ExternalLink aria-label="새 창" size={14} /></a>
                : <span>{article.title}</span>}
              <small>{article.source}</small>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}

function IssueButton({ card, onOpen }: { card: IssueCard; onOpen: () => void }) {
  return (
    <button type="button" className="issue-card" aria-haspopup="dialog" onClick={onOpen}>
      <span className="issue-card__picture">
        <img src={card.image} alt="" width={800} height={600} loading="lazy" decoding="async" />
        <span className="issue-card__text">
          <span className="issue-card__topic">{card.label}</span>
          <strong className="issue-card__word">{card.word}</strong>
          {card.figure && <>
            <span className={`issue-card__value ${TONE[card.figure.tone]}`}>{card.figure.value}</span>
            <span className="issue-card__label">{card.figure.label}</span>
          </>}
        </span>
      </span>
      <span className="issue-card__headline">{card.headline}</span>
      <span className="issue-card__foot">
        <span>{card.rows.slice(0, CAPTION_ROWS).map(([label, value]) => `${label} ${value}`).join(" · ")}</span>
        <b>자세히</b>
      </span>
    </button>
  );
}

/** The day's main news topics as pictures with the report's figures; a click opens the full detail. */
export default function IssueCards({ report }: { report: MarketReportBundle }) {
  const [open, setOpen] = useState<IssueCard | null>(null);
  const cards = issueCards(report);
  const removed = report.newsRevision?.removed.length ?? 0;
  return (
    <section className="report-section" id="issues" aria-labelledby="issues-title">
      <div className="report-section__head"><div><h2 id="issues-title">오늘의 이슈</h2></div></div>
      <p className="report-section__note">미국장 {koreanDate(report.marketDate)} 기준{cards.length > 0 && " · 그림을 누르면 수치와 뉴스 전체가 열립니다."}</p>
      {removed > 0 && <p className="report-news-note">나중에 다시 작성한 리포트라, 발행 예정 시각(한국 오전 7시 30분) 이후에 나온 뉴스 {removed}건은 제외했습니다.</p>}
      {!cards.length && <p className="report-news-note">발행 예정 시각까지 수집된 관련 뉴스가 없습니다.</p>}
      {cards.length > 0 && <div className="issue-cards">{cards.map((card) => <IssueButton key={card.topic} card={card} onOpen={() => setOpen(card)} />)}</div>}
      {open && <IssueDialog card={open} onClose={() => setOpen(null)} />}
    </section>
  );
}
