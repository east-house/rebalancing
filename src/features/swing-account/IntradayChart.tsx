import { useId } from "react";

import type { IntradayBar, SwingTrade } from "../../api/swingAccount";
import { useElementWidth } from "../../lib/useElementWidth";
import { spreadLabels } from "../trading/CandleChart";
import LevelLegend from "../trading/LevelLegend";

const FULL_WIDTH = 640;
/** Narrower charts are drawn at their real size, with the level labels listed below instead of beside. */
const COMPACT_WIDTH = 480;
const MIN_WIDTH = 240;
const HEIGHT = 240;
const FULL_PAD = { top: 14, right: 132, bottom: 22, left: 8 };
const COMPACT_PAD = { ...FULL_PAD, right: 8 };
/** B/S markers: a square (side 14) with a triangle (height 5) whose tip touches the traded price. */
const SIDE = 14;
const TIP = 5;

/** The pentagon's path with its tip at (x, y), its square below the tip (down) or above it (up). */
const pentagon = (x: number, y: number, below: boolean) => {
  const dir = below ? 1 : -1;
  const half = SIDE / 2;
  return `M ${x} ${y} L ${x + half} ${y + dir * TIP} L ${x + half} ${y + dir * (TIP + SIDE)} L ${x - half} ${y + dir * (TIP + SIDE)} L ${x - half} ${y + dir * TIP} Z`;
};

/** One B/S marker; ``below`` puts the square under the price. */
function Marker({ x, y, buy, below, testId, title }: { x: number; y: number; buy: boolean; below: boolean; testId: string; title: string }) {
  const fill = buy ? "var(--color-up)" : "var(--color-down)";
  const textY = below ? y + TIP + SIDE / 2 + 3.5 : y - TIP - SIDE / 2 + 3.5;
  return (
    <g data-testid={testId}>
      <title>{title}</title>
      <path d={pentagon(x, y, below)} fill={fill} stroke="var(--color-card)" strokeWidth="1.5" strokeLinejoin="round" />
      <text x={x} y={textY} fontSize="10" fontWeight="700" textAnchor="middle" fill="#fff">{buy ? "B" : "S"}</text>
    </g>
  );
}
/** Room above and below the bars, as a share of their price range. */
const RANGE_PAD = 0.08;

const price = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Bar times are shown in New York time, the session's own clock. */
const nyTime = (seconds: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(seconds * 1000));
/** Minutes after New York midnight; the regular session is 09:30–16:00. */
const nyMinutes = (seconds: number) => { const [h, m] = nyTime(seconds).split(":").map(Number); return h * 60 + m; };
const REGULAR = { open: 9 * 60 + 30, close: 16 * 60 };
const isRegular = (seconds: number) => { const minute = nyMinutes(seconds); return minute >= REGULAR.open && minute < REGULAR.close; };
/** Hour labels at least this far apart (px); closer hours are skipped. */
const TICK_GAP = 44;
/** Half the width of an hour label; one closer to the edge is aligned to it instead of cut off. */
const TICK_HALF = 14;

/** stop/target: the plan's exits; entry: the price of a lot bought on an earlier session. */
type Level = { price: number; label: string; tone: "stop" | "target" | "entry" };
type Props = { ticker: string; bars: IntradayBar[]; trades: SwingTrade[]; levels: Level[] };

/** 5-minute candles of one session with the account's buys (B, red) and sells (S, blue) at their bar and price. */
export default function IntradayChart({ ticker, bars, trades, levels }: Props) {
  const [figure, measured] = useElementWidth<HTMLElement>(FULL_WIDTH, MIN_WIDTH);
  const WIDTH = Math.min(FULL_WIDTH, measured);
  const compact = WIDTH < COMPACT_WIDTH;
  const PAD = compact ? COMPACT_PAD : FULL_PAD;
  const clipId = `plot-${useId().replace(/:/g, "")}`;
  if (!bars.length) return <p className="m-0 text-sm text-muted-foreground">{ticker}의 5분 봉 자료가 없습니다.</p>;
  const shown = levels.filter((level) => Number.isFinite(level.price));
  // The scale follows the regular-session bars, the fills and any earlier buy price. Stop and take-profit levels far from
  // them would squash the candles, so those are pinned to the edge with an arrow and their distance;
  // thin extended-hours prints outside the range are clipped at the plot's edge.
  const scaled = bars.some((bar) => isRegular(bar[0])) ? bars.filter((bar) => isRegular(bar[0])) : bars;
  // An earlier lot's buy price is in the scale too, so the chart always shows where it was bought.
  const entries = shown.filter((level) => level.tone === "entry").map((level) => level.price);
  const values = [...scaled.flatMap((bar) => [bar[2], bar[3]]), ...trades.map((trade) => trade.price), ...entries];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const room = (high - low || high * 0.01 || 1) * RANGE_PAD;
  const min = low - room;
  const max = high + room;
  const span = max - min;
  const plotWidth = WIDTH - PAD.left - PAD.right;
  const y = (value: number) => PAD.top + ((max - value) / span) * (HEIGHT - PAD.top - PAD.bottom);
  const step = plotWidth / bars.length;
  const x = (index: number) => PAD.left + step * index + step / 2;
  const body = Math.max(1, step * 0.6);
  const indexAt = (iso: string) => {
    const seconds = Date.parse(iso) / 1000;
    const found = bars.findIndex((bar) => bar[0] > seconds);
    return found === -1 ? bars.length - 1 : Math.max(0, found - 1);
  };
  const color = (tone: Level["tone"]) => (tone === "stop" ? "var(--color-destructive)" : tone === "entry" ? "var(--color-up)" : "var(--color-success)");
  const lastClose = bars[bars.length - 1][4];
  const inRange = (value: number) => value >= min && value <= max;
  const away = (value: number) => `${value >= lastClose ? "+" : "−"}${Math.abs((value / lastClose - 1) * 100).toFixed(1)}%`;
  const marks = shown.map((level) => (inRange(level.price)
    ? { key: level.label, y: y(level.price), text: `${level.label} ${price(level.price)}`, color: color(level.tone), off: false }
    : { key: level.label, y: level.price > max ? PAD.top : HEIGHT - PAD.bottom, color: color(level.tone), off: true,
      text: `${level.price > max ? "↑" : "↓"} ${level.label} ${price(level.price)} (${away(level.price)})` }));
  const regularIndexes = bars.flatMap((bar, index) => (isRegular(bar[0]) ? [index] : []));
  const extended = bars.length - regularIndexes.length;
  const hourTicks = bars.flatMap((bar, index) => (nyMinutes(bar[0]) % 60 === 0 ? [index] : []))
    // Measured from the last label kept, so narrow charts label every second or third hour.
    .reduce<number[]>((kept, index) => (kept.length === 0 || x(index) - x(kept[kept.length - 1]) >= TICK_GAP ? [...kept, index] : kept), []);
  const summary = `${ticker} 5분 봉 ${bars.length}개${extended ? `(시간외 ${extended}개 포함)` : ""}, ${nyTime(bars[0][0])}~${nyTime(bars[bars.length - 1][0])} (미 동부시간)`
    + trades.map((trade) => `, ${nyTime(Date.parse(trade.at) / 1000)} ${trade.side === "BUY" ? "매수" : "매도"} ${price(trade.price)}`).join("");

  return (
    <figure ref={figure} className="m-0 grid min-w-0 gap-1">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={summary} className="h-auto w-full max-w-[720px]">
        {extended > 0 && regularIndexes.length > 0 && (
          <rect data-testid="regular-session" x={x(regularIndexes[0]) - step / 2} y={PAD.top} width={step * (regularIndexes.at(-1)! - regularIndexes[0] + 1)}
            height={HEIGHT - PAD.top - PAD.bottom} fill="var(--color-muted)" opacity="0.6" />
        )}
        <line x1={PAD.left} x2={WIDTH - PAD.right} y1={HEIGHT - PAD.bottom} y2={HEIGHT - PAD.bottom} stroke="var(--color-border)" />
        {hourTicks.map((index) => (
          <g key={`tick-${bars[index][0]}`} data-testid="hour-tick">
            <line x1={x(index)} x2={x(index)} y1={HEIGHT - PAD.bottom} y2={HEIGHT - PAD.bottom + 3} stroke="var(--color-border)" />
            <text x={x(index)} y={HEIGHT - 6} fontSize="10" textAnchor={x(index) < PAD.left + TICK_HALF ? "start" : x(index) > WIDTH - TICK_HALF ? "end" : "middle"} fill="var(--color-muted-foreground)">{nyTime(bars[index][0])}</text>
          </g>
        ))}
        <defs>
          <clipPath id={clipId}><rect x={PAD.left} y={PAD.top} width={plotWidth} height={HEIGHT - PAD.top - PAD.bottom} /></clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          {bars.map(([stamp, open, high, low, close], index) => {
            const fill = close >= open ? "var(--color-up)" : "var(--color-down)";
            const top = y(Math.max(open, close));
            return (
              <g key={stamp} stroke={fill} fill={fill} opacity={isRegular(stamp) ? 1 : 0.35} data-testid={isRegular(stamp) ? "regular-bar" : "extended-bar"}>
                <line x1={x(index)} x2={x(index)} y1={y(high)} y2={y(low)} />
                <rect x={x(index) - body / 2} y={top} width={body} height={Math.max(1, y(Math.min(open, close)) - top)} />
              </g>
            );
          })}
        </g>
        {shown.filter((level) => inRange(level.price)).map((level) => (
          <line key={level.label} x1={PAD.left} x2={WIDTH - PAD.right} y1={y(level.price)} y2={y(level.price)}
            stroke={color(level.tone)} strokeDasharray={level.tone === "entry" ? "2 3" : "5 4"} strokeWidth={level.tone === "entry" ? 1.6 : 1.2} opacity="0.8" />
        ))}
        {!compact && spreadLabels(marks, PAD.top + 4, HEIGHT - PAD.bottom - 2).map((mark) => (
          <text key={mark.key} x={WIDTH - PAD.right + 4} y={mark.labelY + 4} fontSize="11" fontWeight="600" fill={mark.color}
            data-testid={marks.find((item) => item.key === mark.key)?.off ? "offscale-label" : "level-label"}>{mark.text}</text>
        ))}
        {/* A lot bought on an earlier session: its B sits at the chart's left edge, at the buy price. */}
        {shown.filter((level) => level.tone === "entry").map((level) => {
          const cy = y(level.price);
          const below = cy + TIP + SIDE <= HEIGHT - PAD.bottom;
          return <Marker key={`entry-${level.label}`} x={PAD.left + SIDE / 2} y={cy} buy below={below} testId="carried-buy-marker" title={`${level.label} ${price(level.price)} (이전 거래일 매수)`} />;
        })}
        {trades.map((trade) => {
          const cy = y(trade.price);
          const buy = trade.side === "BUY";
          // B hangs below the fill price, S sits above it; flipped when it would leave the plot.
          const below = buy ? cy + TIP + SIDE <= HEIGHT - PAD.bottom : cy - TIP - SIDE < PAD.top;
          return <Marker key={trade.id} x={x(indexAt(trade.at))} y={cy} buy={buy} below={below} testId={buy ? "buy-marker" : "sell-marker"}
            title={`${nyTime(Date.parse(trade.at) / 1000)} ${buy ? "매수" : "매도"} ${trade.shares}주 @ ${price(trade.price)} · ${trade.reason}`} />;
        })}
      </svg>
      {compact && <LevelLegend items={shown.map((level, index) => ({ key: level.label, text: marks[index].text, color: marks[index].color, dash: level.tone === "entry" ? "2 3" : "5 4" }))} />}
    </figure>
  );
}
