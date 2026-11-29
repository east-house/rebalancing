import { useEffect, useState } from "react";

const KEY = "tm.watchlist.v1";
const EVENT = "tm:watchlist";

export function readWatchlist(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

function write(list: string[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage unavailable: keep in memory only */ }
  window.dispatchEvent(new Event(EVENT));
}

export function toggleWatch(ticker: string): void {
  const list = readWatchlist();
  write(list.includes(ticker) ? list.filter((item) => item !== ticker) : [...list, ticker]);
}

/** Watchlist kept in this browser only. */
export function useWatchlist(): string[] {
  const [list, setList] = useState(readWatchlist);
  useEffect(() => {
    const update = () => setList(readWatchlist());
    window.addEventListener(EVENT, update);
    window.addEventListener("storage", update);
    return () => { window.removeEventListener(EVENT, update); window.removeEventListener("storage", update); };
  }, []);
  return list;
}
