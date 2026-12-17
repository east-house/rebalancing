"""Each market report's group ranking, as the selection review needs it (read only).

The trading report draws its swing candidates from the top CANDIDATE_GROUP_RANKS (3) sectors and
themes (src/features/trading/tradingRules.ts, swingCandidates). To judge that step the review needs
what the report knew about every group, not only the top three: each sector's and theme's rank, its
ETF (the report's sector ETF, or the theme's proxy ETF, from tradeLevels) and its leader. Bundles
hold all of it; this module keeps that part, one entry per tradeDate, in ``groups.json`` next to the
backtest's plans so the review (and the reviewer, from the artifact) need not keep whole bundles.

Nothing here reads or converts dates: each entry carries the bundle's own tradeDate.
"""

from __future__ import annotations

import json
from pathlib import Path

GROUPS_FILE = "groups.json"
ETF_ROLES = {"sector_etf": "sector", "theme_etf": "theme"}
LEADER_ROLES = {"sector_leader": "sector", "theme_leader": "theme"}


def _rank(row: dict) -> int | None:
    value = row.get("rank")
    return int(value) if isinstance(value, (int, float)) else None


def from_bundle(bundle: dict) -> dict | None:
    """One report's groups: [{scope, group, rank, etf}] and leaders: [{scope, group, rank, ticker}]."""

    day = bundle.get("tradeDate")
    if not day:
        return None
    levels = bundle.get("tradeLevels") or []
    etf = {(ETF_ROLES[level["role"]], level.get("group")): level["ticker"]
           for level in levels if level.get("role") in ETF_ROLES and level.get("ticker")}
    for row in bundle.get("themes") or []:
        if row.get("proxy"):
            etf.setdefault(("theme", row.get("theme")), row["proxy"])
    groups = [{"scope": "sector", "group": row.get("sector"), "rank": _rank(row)} for row in bundle.get("sectors") or []]
    groups += [{"scope": "theme", "group": row.get("theme"), "rank": _rank(row)} for row in bundle.get("themes") or []]
    groups = [{**row, "etf": etf.get((row["scope"], row["group"]))} for row in groups if row["group"] and row["rank"] is not None]
    rank = {(row["scope"], row["group"]): row["rank"] for row in groups}
    leaders = [{"scope": scope, "group": level.get("group"), "rank": rank.get((scope, level.get("group"))), "ticker": level["ticker"]}
               for level in levels if (scope := LEADER_ROLES.get(level.get("role"))) and level.get("ticker")]
    return {"tradeDate": day, "groups": groups, "leaders": [row for row in leaders if row["rank"] is not None]}


def extract(folder: Path) -> list[dict]:
    """Every bundle's groups in the folder, in tradeDate order (one entry per tradeDate)."""

    entries: dict[str, dict] = {}
    for path in sorted(folder.glob("*.json")):
        entry = from_bundle(json.loads(path.read_text(encoding="utf-8")))
        if entry is not None:
            entries[entry["tradeDate"]] = entry
    return [entries[day] for day in sorted(entries)]


def tickers(entries: list[dict]) -> set[str]:
    """Every group ETF and leader the review needs daily bars of."""

    out = set()
    for entry in entries:
        out |= {row["etf"] for row in entry["groups"] if row.get("etf")}
        out |= {row["ticker"] for row in entry["leaders"]}
    return out


def save(entries: list[dict], folder: Path) -> Path:
    path = folder / GROUPS_FILE
    path.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")
    return path


def load(folder: Path) -> list[dict]:
    path = folder / GROUPS_FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
