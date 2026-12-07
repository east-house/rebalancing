import type { IntradayBar, SwingTrade } from "../../api/swingAccount";
import { spreadLabels } from "../trading/CandleChart";

const WIDTH = 640;
const HEIGHT = 240;
const PAD = { top: 14, right: 96, bottom: 22, left: 8 };
const MARKER = 6;

const price = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Bar times are shown in New York time, the session's own clock. */
const nyTime = (seconds: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(seconds * 1000));
/** Minutes after New York midnight; the regular session is 09:30–16:00. */
const nyMinutes = (seconds: number) => { const [h, m] = nyTime(seconds).split(":").map(Number); return h * 60 + m; };
const REGULAR = { open: 9 * 60 + 30, close: 16 * 60 };
const isRegular = (seconds: number) => { const minute = nyMinutes(seconds); return minute >= REGULAR.open && minute < REGULAR.close; };
/** Hour labels at least this far apart (px); closer hours are skipped. */
const TICK_GAP = 44;

type Level = { price: number; label: string; tone: "stop" | "target" };
type Props = { ticker: string; bars: IntradayBar[]; trades: SwingTrade[]; levels: Level[]; source?: string };

/** 5-minute candles of one session with the account's buys (▲) and sells (▼) at their bar and price. */
export default function IntradayChart({ ticker, bars, trades, levels, source }: Props) {
  if (!bars.length) return <p className="m-0 text-sm text-muted-foreground">{ticker}의 5분 봉 자료가 없습니다.</p>;
  const shown = levels.filter((level) => Number.isFinite(level.price));
  const values = [...bars.flatMap((bar) => [bar[2], bar[3]]), ...trades.map((trade) => trade.price), ...shown.map((level) => level.price)];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || max || 1;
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
  const color = (tone: Level["tone"]) => (tone === "stop" ? "var(--color-destructive)" : "var(--color-success)");
  const marks = shown.map((level) => ({ key: level.label, y: y(level.price), text: `${level.label} ${price(level.price)}`, color: color(level.tone) }));
  const regularIndexes = bars.flatMap((bar, index) => (isRegular(bar[0]) ? [index] : []));
  const extended = bars.length - regularIndexes.length;
  const hourTicks = bars.flatMap((bar, index) => (nyMinutes(bar[0]) % 60 === 0 ? [index] : []))
    .filter((index, position, all) => position === 0 || x(index) - x(all[position - 1]) >= TICK_GAP);
  const summary = `${ticker} 5분 봉 ${bars.length}개${extended ? `(시간외 ${extended}개 포함)` : ""}, ${nyTime(bars[0][0])}~${nyTime(bars[bars.length - 1][0])} (미 동부시간)`
    + trades.map((trade) => `, ${nyTime(Date.parse(trade.at) / 1000)} ${trade.side === "BUY" ? "매수" : "매도"} ${price(trade.price)}`).join("");

  return (
    <figure className="m-0 grid gap-1">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={summary} className="h-auto w-full max-w-[720px]">
        {extended > 0 && regularIndexes.length > 0 && (
          <rect data-testid="regular-session" x={x(regularIndexes[0]) - step / 2} y={PAD.top} width={step * (regularIndexes.at(-1)! - regularIndexes[0] + 1)}
            height={HEIGHT - PAD.top - PAD.bottom} fill="var(--color-muted)" opacity="0.6" />
        )}
        <line x1={PAD.left} x2={WIDTH - PAD.right} y1={HEIGHT - PAD.bottom} y2={HEIGHT - PAD.bottom} stroke="var(--color-border)" />
        {hourTicks.map((index) => (
          <g key={`tick-${bars[index][0]}`} data-testid="hour-tick">
            <line x1={x(index)} x2={x(index)} y1={HEIGHT - PAD.bottom} y2={HEIGHT - PAD.bottom + 3} stroke="var(--color-border)" />
            <text x={x(index)} y={HEIGHT - 6} fontSize="10" textAnchor="middle" fill="var(--color-muted-foreground)">{nyTime(bars[index][0])}</text>
          </g>
        ))}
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
        {shown.map((level) => (
          <line key={level.label} x1={PAD.left} x2={WIDTH - PAD.right} y1={y(level.price)} y2={y(level.price)}
            stroke={color(level.tone)} strokeDasharray="5 4" strokeWidth="1.2" opacity="0.8" />
        ))}
        {spreadLabels(marks, PAD.top + 4, HEIGHT - PAD.bottom - 2).map((mark) => (
          <text key={mark.key} x={WIDTH - PAD.right + 4} y={mark.labelY + 4} fontSize="11" fontWeight="600" fill={mark.color}>{mark.text}</text>
        ))}
        {trades.map((trade) => {
          const cx = x(indexAt(trade.at));
          const cy = y(trade.price);
          const buy = trade.side === "BUY";
          const points = buy
            ? `${cx},${cy} ${cx - MARKER},${cy + MARKER * 1.6} ${cx + MARKER},${cy + MARKER * 1.6}`
            : `${cx},${cy} ${cx - MARKER},${cy - MARKER * 1.6} ${cx + MARKER},${cy - MARKER * 1.6}`;
          return (
            <polygon key={trade.id} data-testid={buy ? "buy-marker" : "sell-marker"} points={points}
              fill={buy ? "var(--color-buy, var(--color-up))" : "var(--color-sell, var(--color-down))"} stroke="var(--color-card)" strokeWidth="1">
              <title>{`${nyTime(Date.parse(trade.at) / 1000)} ${buy ? "매수" : "매도"} ${trade.shares}주 @ ${price(trade.price)} · ${trade.reason}`}</title>
            </polygon>
          );
        })}
      </svg>
      <figcaption className="text-xs text-muted-foreground">
        ▲ 매수 · ▼ 매도 · 시각은 미 동부시간{extended > 0 ? " · 회색 구간이 정규장(09:30–16:00), 흐린 봉은 시간외 거래(매매 판단에는 쓰지 않음)" : ""}
        {source ? ` · 시세 ${source}` : ""}
      </figcaption>
    </figure>
  );
}
