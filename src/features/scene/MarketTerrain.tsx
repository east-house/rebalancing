import type { ReactNode } from "react";

import { fixed, signedPct } from "../../lib/format";
import { cn } from "../../lib/utils";
import { TERRAIN_TICKER, useTerrain } from "./useTerrain";
import type { Terrain, Weather } from "./terrain";

/** Label below the point when the words or the peak label are close above it. */
const labelBelow = ({ peak, last }: Terrain): boolean => last.y < 30 || (peak.x > 50 && last.y < 60);
const monthDay = (date: string): string => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;

/** Sun and clouds or rain behind the words. */
function Sky({ weather }: { weather: Weather }) {
  return <svg className="terrain-sky" viewBox="0 0 520 220" aria-hidden>
    {weather !== "rain" && <circle cx={weather === "clear" ? 390 : 352} cy={weather === "clear" ? 74 : 104} r="44" fill="var(--scene-sun)" opacity={weather === "cloudy" ? 0.35 : 1} />}
    {weather !== "clear" && <g fill="var(--scene-cloud)">
      <path d="M318 132c2-20 20-30 36-24 8-20 38-24 50-4 18-6 34 6 34 22 14 0 20 18 6 24H326c-20 0-22-16-8-18z" />
      {weather !== "partly" && <path d="M178 88c2-16 16-22 28-18 8-16 32-18 40-2 14-4 26 4 26 16 12 0 16 14 4 20H186c-16 0-18-14-8-16z" opacity=".8" />}
    </g>}
    {weather === "rain" && <path d="M334 162l-8 22m32-22-8 22m32-22-8 22m32-22-8 22m32-22-8 22M196 116l-6 18m28-18-6 18m28-18-6 18" stroke="var(--scene-mid)" strokeWidth="2.5" strokeLinecap="round" fill="none" />}
  </svg>;
}

function ridge(terrain: Terrain): string {
  return terrain.points.map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ");
}

/** The year's closes as land, the 200-session average as the water level. Text labels are HTML, so they keep their size on phones. */
function Ridge({ terrain }: { terrain: Terrain }) {
  const { peak, last, average } = terrain;
  const line = ridge(terrain);
  return <>
    <svg className="terrain-land" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="terrain-rock" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--scene-near)" /><stop offset="1" stopColor="var(--scene-dark)" /></linearGradient>
      </defs>
      <polygon points={`0,100 ${line} ${last.x},100`} fill="url(#terrain-rock)" />
      <polyline points={line} fill="none" stroke="var(--scene-snow)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {average && <>
        <rect x="0" y={average.y} width="100" height={100 - average.y} fill="var(--scene-water)" opacity=".62" />
        <line x1="0" x2="100" y1={average.y} y2={average.y} stroke="var(--scene-snow)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </>}
    </svg>
    <span className={cn("terrain-mark terrain-peak", peak.x > 60 && "is-left")} style={{ left: `${peak.x}%`, top: `${peak.y}%` }}>
      <svg viewBox="0 0 22 34" aria-hidden><path d="M3 1v33" stroke="var(--scene-dark)" strokeWidth="2.5" /><path d="M4 2l17 6-17 7z" fill="var(--scene-flag)" /></svg>
      <span>1년 최고 <b>{fixed(peak.close)}</b><small>{monthDay(peak.date)}</small></span>
    </span>
    <span className={cn("terrain-mark terrain-now", labelBelow(terrain) && "is-below")} style={{ left: `${last.x}%`, top: `${last.y}%` }}>
      <i aria-hidden /><span>{monthDay(last.date)} <b>{fixed(last.close)}</b><small>최고 대비 {signedPct(last.close / peak.close - 1)}</small></span>
    </span>
    {average && <span className="terrain-water" style={{ top: `${average.y}%` }}>200일 평균 <b>{fixed(average.value)}</b></span>}
  </>;
}

/** Opening picture of the home page: the market reading over a landscape drawn from the S&P 500 ETF's closes. */
export default function MarketTerrain({ marketDate, weather, children }: { marketDate: string; weather: Weather; children: ReactNode }) {
  const terrain = useTerrain(marketDate);
  return <div className={cn("terrain", `sky-${weather}`)}>
    <Sky weather={weather} />
    <div className="terrain-words">{children}</div>
    <figure className="terrain-figure">
      <svg className="terrain-far" viewBox="0 0 1200 260" preserveAspectRatio="xMidYMax slice" aria-hidden>
        <path d="M0 260V150l70-44 52 30 86-78 74 66 60-36 92 74 88-92 64 50 92-96 104 110 70-52 88 62 84-82 96 72 80-50v126z" fill="var(--scene-far)" />
        <path d="M0 260v-62l110-46 96 40 120-74 104 72 96-34 130 58 124-88 110 74 104-42 98 50 108-44v96z" fill="var(--scene-haze)" />
      </svg>
      {terrain && <Ridge terrain={terrain} />}
      <figcaption className="terrain-caption">
        {terrain ? <>능선은 S&amp;P 500 ETF({TERRAIN_TICKER})의 {terrain.points[0].date.slice(0, 4)}년 {monthDay(terrain.points[0].date)}부터 {monthDay(terrain.last.date)}까지 종가{terrain.average ? ", 수면은 200일 평균" : ""}입니다.</> : null}
      </figcaption>
    </figure>
  </div>;
}
