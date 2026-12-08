import type { ChangeParagraph } from "./sessionChanges";

/**
 * Step 2 · 전일 대비 변화: what changed since the previous US session's report, in prose. The same
 * paragraphs are written into the prerendered page by scripts/site/buildSite.tsx.
 */
export default function ChangesSection({ changes }: { changes: ChangeParagraph[] }) {
  if (changes.length === 0) return null;
  return (
    <section className="report-section report-changes" id="changes" aria-labelledby="report-changes-title">
      <div className="report-section__head"><div><h2 id="report-changes-title">전일 대비 변화</h2></div></div>
      <div className="report-changes__body">
        {changes.map((change) => (
          <div key={change.title}>
            <h3>{change.title}</h3>
            <p>{change.text}</p>
          </div>
        ))}
        <p className="report-changes__note">규칙에 따라 리포트 수치로 자동 작성한 해설이며 매수·매도 추천이 아닙니다.</p>
      </div>
    </section>
  );
}
