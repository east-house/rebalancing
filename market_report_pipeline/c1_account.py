"""Advance the shared C1 account of the portfolio report and publish it beside the I1 reports.

The account is calculated with the same TypeScript code the portfolio report page used in the
browser (scripts/portfolio/c1Account.ts -> src/features/portfolio-report/accountUpdate.ts), so every
visitor reads one finished account instead of recalculating it. It starts on START_DATE with
INITIAL_CAPITAL and the C1 design cash share, and only reports after its last day are applied.
Report dates come from the published index; nothing here converts or chooses dates.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import tempfile
from pathlib import Path
from typing import Callable

from .c1_dividends import Loader, held_since, load_dividends
from .support import PROJECT_ROOT

ACCOUNT_KEY = "portfolio-reports/c1-account.json"
INDEX_KEY = "portfolio-reports/index.json"
#: Dividends of the held tickers, read by scripts/portfolio/c1Account.ts from the exported folder.
DIVIDENDS_KEY = "dividends.json"
START_DATE = "2026-08-17"
INITIAL_CAPITAL = 10000
CASH_RESERVE = 0.4
#: Objects the account reads for each report date, by logical key.
DAY_OBJECTS = ("portfolio-reports/{day}.json", "portfolio-reports/strategy-inputs/{day}.json",
               "portfolio-reports/core-quotes/{day}.json", "portfolio-reports/cash-quotes/{day}.json")

Runner = Callable[[Path, str, Path], None]


def run_script(folder: Path, previous: str, output: Path) -> None:
    subprocess.run(["npx", "vite-node", "scripts/portfolio/c1Account.ts", "--", str(folder), previous, str(output),
                    START_DATE, str(INITIAL_CAPITAL), str(CASH_RESERVE)], cwd=PROJECT_ROOT, check=True)


def _write(folder: Path, key: str, value: dict) -> None:
    path = folder / key
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


def export_objects(store, folder: Path, previous: dict | None) -> list[str]:
    """Write the index and every object of the report dates after the account's last day."""
    index = store.load(INDEX_KEY) or {"reports": []}
    last = previous["days"][-1]["reportDate"] if previous and previous.get("days") else ""
    days = sorted(item["reportDate"] for item in index["reports"]
                  if item["reportDate"] >= START_DATE and item["reportDate"] > last)
    _write(folder, INDEX_KEY, {"reports": index["reports"]})
    for day in days:
        for pattern in DAY_OBJECTS:
            value = store.load(pattern.format(day=day))
            if value is not None:
                _write(folder, pattern.format(day=day), value)
    return days


def waiting_days(store) -> list[str]:
    """Published report dates the account has not applied yet."""
    index = store.load(INDEX_KEY) or {"reports": []}
    previous = store.load(ACCOUNT_KEY)
    last = previous["days"][-1]["reportDate"] if previous and previous.get("days") else ""
    return sorted(item["reportDate"] for item in index["reports"] if item["reportDate"] >= START_DATE and item["reportDate"] > last)


def export_dividends(store, folder: Path, previous: dict | None, days: list[str], load: Loader) -> dict[str, str]:
    """Write the dividends of recently held tickers; returns the tickers that could not be read.
    A missed one is credited on a later report, so a failure is reported and never raised."""
    held = held_since(previous) if previous else None
    if held is None:
        return {}
    tickers, first = held
    sessions = {item["reportDate"]: item.get("marketDate") for item in (store.load(INDEX_KEY) or {"reports": []})["reports"]}
    last = max((sessions.get(day) or "" for day in days), default="") or days[-1]
    try:
        dividends, failed = load(tickers, first, last)
    except Exception as error:  # reported by the caller, never hidden
        return {"*": f"{type(error).__name__}: {error}"}
    _write(folder, DIVIDENDS_KEY, dividends)
    return failed


def check_account(account: dict, previous: dict | None) -> None:
    if account.get("strategy") != "c1" or account.get("startDate") != START_DATE or account.get("initialCapital") != INITIAL_CAPITAL:
        raise ValueError("C1 account settings changed")
    dates = [day["reportDate"] for day in account.get("days", [])]
    if dates != sorted(set(dates)):
        raise ValueError("C1 account days are not in report order")
    old = [day["reportDate"] for day in (previous or {}).get("days", [])]
    if dates[:len(old)] != old:
        raise ValueError("C1 account rewrote days it had already published")
    credited = [item["id"] for item in account.get("dividends", [])]
    if len(credited) != len(set(credited)):
        raise ValueError("C1 account credited a dividend twice")
    before = [item["id"] for item in (previous or {}).get("dividends", [])]
    if credited[:len(before)] != before:
        raise ValueError("C1 account rewrote dividends it had already credited")


def update_c1_account(store, runner: Runner = run_script, dividends: Loader = load_dividends) -> dict:
    """Advance and stage+commit the account when it changed. Returns a short status for the log."""
    previous = store.load(ACCOUNT_KEY)
    with tempfile.TemporaryDirectory() as name:
        folder = Path(name)
        days = export_objects(store, folder / "objects", previous)
        if not days:
            return {"c1Account": "unchanged", "through": previous["days"][-1]["reportDate"] if previous and previous.get("days") else None}
        failed = export_dividends(store, folder / "objects", previous, days, dividends)
        if failed:
            print("::warning title=C1 dividends::" + json.dumps(failed, ensure_ascii=False))
        previous_path = "-"
        if previous:
            _write(folder, "previous.json", previous)
            previous_path = str(folder / "previous.json")
        output = folder / "account.json"
        runner(folder / "objects", previous_path, output)
        account = json.loads(output.read_text(encoding="utf-8"))
    check_account(account, previous)
    halted = (account.get("shared") or {}).get("halted")
    through = account["days"][-1]["reportDate"] if account.get("days") else None
    if not account.get("days"):
        return {"c1Account": "waiting", "halted": halted}
    unchanged = previous and len(previous["days"]) == len(account["days"]) and (previous.get("shared") or {}).get("halted") == halted
    if unchanged:
        return {"c1Account": "unchanged", "through": through, "halted": halted}
    store.stage(ACCOUNT_KEY, account)
    store.commit()
    return {"c1Account": "published", "through": through, "equity": account["days"][-1]["equity"],
            "dividends": round(sum(item["cash"] for item in account.get("dividends", [])), 2), "halted": halted}


def main() -> None:
    argparse.ArgumentParser(description=__doc__).parse_args()
    from .report_store import ReportStore
    print(json.dumps(update_c1_account(ReportStore.from_environment("portfolio")), ensure_ascii=False))


if __name__ == "__main__":
    main()
