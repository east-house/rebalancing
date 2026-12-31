import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";

import type { MarketReportBundle } from "../../api/marketReports";
import { Button } from "../../components/ui/button";
import { issueCards, type IssueCard, type IssueTone } from "./issueRules";
import { koreanDate } from "./reportFormat";

const TONE: Record<IssueTone, string> = { up: "text-up", down: "text-down", flat: "text-foreground" };
/** Figures beside the main one that fit on the market line under the picture. */
const CAPTION_ROWS = 3;
/** Sentences on the card itself; the opened card also says what follows. */
const CARD_FACTS = 2;
const LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/deed.ko";

function IssueDialog({ card, onClose }: { card: IssueCard; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="issue-dialog" aria-labelledby="issue-dialog-title" onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="issue-dialog__body">
        <div className="flex items-start justify-between gap-3">
          <h2 id="issue-dialog-title" className="m-0 text-xl font-bold">{card.title}</h2>
          <Button variant="outline" onClick={() => dialog.current?.close()}>닫기</Button>
        </div>
        {card.written && <dl className="issue-dialog__facts">
          {card.facts.map(([label, sentence]) => <div key={label}><dt>{label}</dt><dd>{sentence}</dd></div>)}
        </dl>}
        <dl className="issue-dialog__figures">
          {card.figure && <div><dt>{card.figure.label}</dt><dd className={TONE[card.figure.tone]}>{card.figure.value}</dd></div>}
          {card.rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        {card.interpretation && <p className="m-0 text-sm text-muted-foreground">확인할 점: {card.interpretation}</p>}
        <h3 className="m-0 mt-5 text-base font-bold">{card.written ? "근거 자료와 관련 뉴스" : "관련 뉴스"} {card.articles.length}건</h3>
        {card.written && <p className="m-0 mt-1 text-sm text-muted-foreground">영문 자료를 한국어로 옮겨 요약했습니다. 뜻이 다를 수 있으니 원문을 함께 확인하세요.</p>}
        <ul className="issue-dialog__news">
          {card.articles.map((article) => (
            <li key={article.url || article.title}>
              {article.url
                ? <a href={article.url} target="_blank" rel="noopener noreferrer">{article.title} <ExternalLink aria-label="새 창" size={14} /></a>
                : <span>{article.title}</span>}
              <small>{article.source}{article.license && <> · <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer">{article.license}</a></>}</small>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}

function IssueButton({ card, onOpen }: { card: IssueCard; onOpen: () => void }) {
  const market = card.rows.slice(0, CAPTION_ROWS).map(([label, value]) => `${label.replace(" 1일", "")} ${value}`).join(" · ");
  return (
    <button type="button" className="issue-card" aria-haspopup="dialog" onClick={onOpen}>
      <span className="issue-card__picture">
        <img src={card.image} alt="" width={800} height={600} loading="lazy" decoding="async" />
        <span className="issue-card__text">
          <span className="issue-card__topic">{card.label}</span>
          <strong className="issue-card__title">{card.title}</strong>
          {card.figure && <span className="issue-card__figure">
            <span className={`issue-card__value issue-card__value--${card.figure.tone}`}>{card.figure.value}</span>
            <span className="issue-card__label">{card.figure.label}</span>
          </span>}
        </span>
      </span>
      <span className="issue-card__facts">
        {card.facts.slice(0, CARD_FACTS).map(([label, sentence]) => <span key={label}><b>{label}</b><span>{sentence}</span></span>)}
        {market && <span><b>시장</b><span>{market}</span></span>}
      </span>
      <span className="issue-card__more">기사와 수치 자세히</span>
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
      <p className="report-section__note">미국장 {koreanDate(report.marketDate)} 기준{cards.length > 0 && " · 누르면 관련 기사와 수치가 모두 열립니다."}</p>
      {removed > 0 && <p className="report-news-note">나중에 다시 작성한 리포트라, 발행 예정 시각(한국 오전 7시 30분) 이후에 나온 뉴스 {removed}건은 제외했습니다.</p>}
      {!cards.length && <p className="report-news-note">발행 예정 시각까지 수집된 관련 뉴스가 없습니다.</p>}
      {cards.length > 0 && <div className="issue-cards">{cards.map((card) => <IssueButton key={card.topic} card={card} onOpen={() => setOpen(card)} />)}</div>}
      {open && <IssueDialog card={open} onClose={() => setOpen(null)} />}
    </section>
  );
}
