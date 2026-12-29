"""What the swing account's idle cash would have made in a T-bill ETF (BIL): a comparison only.

The account itself keeps its cash at 0% and none of its rules read this. The cash held at one
session's close earns BIL's return (dividends included) to the next session's close, and every
change of the cash balance is a BIL trade at the account's own fee rate. The first session's cash
is bought at that session's close. Partial shares are allowed. Sessions are the account's own days.
"""

from __future__ import annotations

from typing import Callable, Mapping

import pandas as pd

from .support import _download_yahoo_frame

TICKER = "BIL"
#: Dividend-adjusted closes by session date, from the first to the last date given.
CloseLoader = Callable[[str, str], Mapping[str, float]]


def load_closes(first: str, last: str) -> dict[str, float]:
    frame = _download_yahoo_frame(TICKER, pd.Timestamp(first), pd.Timestamp(last) + pd.Timedelta(days=1),
                                  timeout=20, max_retries=2)
    frame = frame.dropna(subset=["close"])
    return {stamp.strftime("%Y-%m-%d"): float(close) for stamp, close in zip(frame["date"], frame["close"])}


def idle_cash(days: list[dict], closes: Mapping[str, float], fee_rate: float) -> dict | None:
    """Gain after fees at each session's close, up to the last session before a missing price."""
    if not days or days[0]["date"] not in closes:
        return None
    fees = days[0]["cash"] * fee_rate
    gain = -fees
    rows = [{"date": days[0]["date"], "gain": round(gain, 2)}]
    for before, day in zip(days, days[1:]):
        if day["date"] not in closes:
            break
        fee = abs(day["cash"] - before["cash"]) * fee_rate
        gain += (before["cash"] + gain) * (closes[day["date"]] / closes[before["date"]] - 1) - fee
        fees += fee
        rows.append({"date": day["date"], "gain": round(gain, 2)})
    return {"ticker": TICKER, "fees": round(fees, 2), "days": rows}


def refreshed(account: dict, load: CloseLoader | None = None) -> dict | None:
    """A new comparison when the saved one does not reach the account's last settled session;
    None when there is nothing new. Price errors are raised for the caller to report."""
    days = account.get("days") or []
    saved = (account.get("idleCash") or {}).get("days") or []
    if not days or (saved and saved[-1]["date"] == days[-1]["date"]):
        return None
    result = idle_cash(days, (load or load_closes)(days[0]["date"], days[-1]["date"]), account["feeRate"])
    if result is None or (saved and result["days"][-1]["date"] <= saved[-1]["date"]):
        return None
    return result
