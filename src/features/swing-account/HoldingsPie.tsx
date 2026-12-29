import type { SwingAccount } from "../../api/swingAccount";
import { markPrice } from "./valuation";

/** Categorical slots in fixed order (validated: CVD and normal-vision separation pass on white). Below 3:1
 * contrast for some, so every slice is named with its share and value in the legend beside the chart. */
const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
/** Cash is not a holding: a neutral gray, always last. */
const CASH = "#b4b4b4";
const SIZE = 168;
const RADIUS = 80;
const HOLE = 50;
/** Surface gap between slices (px). */
const GAP = 2;

export interface Slice { key: string; label: string; value: number; color: string }

const money = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const share = (value: number, total: number) => `${((value / total) * 100).toFixed(1)}%`;

/** Holdings at their latest price, in the account's own order (so a ticker keeps its colour as values
 * move), more than eight folded into "기타", then cash. */
export function slices(account: SwingAccount): Slice[] {
  const held = account.positions.map((position) => ({ key: position.ticker, label: position.ticker, value: position.shares * markPrice(position) }));
  const shown = held.length > SERIES.length ? held.slice(0, SERIES.length - 1) : held;
  const rest = held.slice(shown.length).reduce((sum, item) => sum + item.value, 0);
  return [
    ...shown.map((item, index) => ({ ...item, color: SERIES[index] })),
    ...(rest > 0 ? [{ key: "other", label: "기타", value: rest, color: SERIES[SERIES.length - 1] }] : []),
    ...(account.cash > 0 ? [{ key: "cash", label: "현금", value: account.cash, color: CASH }] : []),
  ].filter((item) => item.value > 0);
}

function arc(start: number, end: number): string {
  const point = (angle: number, radius: number) => [SIZE / 2 + radius * Math.sin(angle), SIZE / 2 - radius * Math.cos(angle)].map((v) => v.toFixed(2)).join(" ");
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${point(start, RADIUS)} A ${RADIUS} ${RADIUS} 0 ${large} 1 ${point(end, RADIUS)} L ${point(end, HOLE)} A ${HOLE} ${HOLE} 0 ${large} 0 ${point(start, HOLE)} Z`;
}

/** Donut of the account's holdings and cash by value, with a legend that names every slice. */
export default function HoldingsPie({ account }: { account: SwingAccount }) {
  const parts = slices(account);
  const total = parts.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) return null;
  const ends = parts.map((_, index) => parts.slice(0, index + 1).reduce((sum, item) => sum + item.value, 0) / total * Math.PI * 2);
  const summary = `보유 비중: ${parts.map((item) => `${item.label} ${share(item.value, total)}`).join(", ")}`;
  return (
    <figure className="m-0 flex flex-wrap items-center gap-4">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={summary} className="h-40 w-40 shrink-0">
        {parts.length === 1
          ? <circle cx={SIZE / 2} cy={SIZE / 2} r={(RADIUS + HOLE) / 2} fill="none" stroke={parts[0].color} strokeWidth={RADIUS - HOLE} data-testid="pie-slice" />
          : parts.map((item, index) => (
            <path key={item.key} d={arc(index ? ends[index - 1] : 0, ends[index])} fill={item.color} stroke="var(--color-card)" strokeWidth={GAP} data-testid="pie-slice">
              <title>{`${item.label} ${share(item.value, total)} · ${money(item.value)}`}</title>
            </path>
          ))}
        <text x={SIZE / 2} y={SIZE / 2 - 4} textAnchor="middle" fontSize="11" fill="var(--color-muted-foreground)">총자산</text>
        <text x={SIZE / 2} y={SIZE / 2 + 13} textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--color-foreground)">{money(total)}</text>
      </svg>
      <ul className="m-0 grid list-none gap-1 p-0 text-sm" aria-label="보유 비중">
        {parts.map((item) => (
          <li key={item.key} className="flex items-center gap-2 tabular-nums">
            <span aria-hidden="true" className="inline-block h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
            <span className="w-12 font-medium">{item.label}</span>
            <span className="min-w-14 text-right whitespace-nowrap">{share(item.value, total)}</span>
            <span className="text-muted-foreground">{money(item.value)}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
