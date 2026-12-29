export type LegendItem = { key: string; text: string; color: string; dash: string };

/** Price levels under a phone-sized chart, where labels beside the lines would leave no room for the candles. */
export default function LevelLegend({ items }: { items: LegendItem[] }) {
  if (!items.length) return null;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-xs font-semibold tabular-nums" aria-hidden="true">
      {items.map((item) => (
        <li key={item.key} className="inline-flex items-center gap-1 whitespace-nowrap" style={{ color: item.color }}>
          <svg width="16" height="4"><line x1="0" x2="16" y1="2" y2="2" stroke={item.color} strokeWidth="2" strokeDasharray={item.dash} /></svg>{item.text}
        </li>
      ))}
    </ul>
  );
}
