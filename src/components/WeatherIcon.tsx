import type { Weather } from "../features/scene/terrain";

/** Small drawn sky beside a market reading. The reading's own words are always shown next to it. */
export default function WeatherIcon({ weather, className }: { weather: Weather; className?: string }) {
  return <svg viewBox="0 0 48 40" className={className} aria-hidden focusable="false">
    {weather !== "rain" && <circle cx={weather === "clear" ? 24 : 31} cy={weather === "clear" ? 20 : 14} r={weather === "clear" ? 11 : 9} fill="var(--scene-sun)" opacity={weather === "cloudy" ? 0.45 : 1} />}
    {weather === "clear" && <path d="M24 2v4m0 28v4M6 20h4m28 0h4M11.3 7.300l2.8 2.800m19.8 19.8 2.8 2.800m0-25.4-2.8 2.800M14.1 29.900l-2.8 2.8" stroke="var(--scene-sun)" strokeWidth="2.5" strokeLinecap="round" />}
    {weather !== "clear" && <><path d="M12 32a8 8 0 0 1 0-16 10 10 0 0 1 19-2 8 8 0 0 1 11 8 5.5 5.5 0 0 1-2 10z" fill="var(--scene-mid)" /><path d="M12 32a8 8 0 0 1 0-16 10 10 0 0 1 13-7q-9 6-6 14t-3 9z" fill="var(--scene-far)" /></>}
    {weather === "rain" && <path d="M15 35l-1.5 4m9-4-1.5 4m9-4-1.5 4m9-4-1.5 4" stroke="var(--scene-near)" strokeWidth="2" strokeLinecap="round" />}
  </svg>;
}
