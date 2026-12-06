"""Remove news published after the scheduled publication time from reconstructed market reports.

A report rebuilt after its Korean report date (``reconstructed``) collected news up to the end of
that window, so it could show articles from hours or a day after the report was due (07:30 KST,
``context.scheduledFor``). This keeps only news published by that time (as
us_market_report.publication_cutoff now does for new reconstructions) and rebuilds the news
clusters from what remains with the report's own build_news_clusters.

Nothing else changes: dates, keys, prices, the index and reports built on their own date stay as
published. Removed articles and the previous clusters are kept in `newsRevision`. Run with
--dry-run first; it writes a before/after comparison.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Iterable

import pandas as pd

from .io_utils import write_json
from .report_store import ReportStore
from .us_market_html_report import build_news_clusters


def _published(item: dict[str, Any]) -> pd.Timestamp:
    """``published_at`` is naive UTC (us_market_report._parse_rss)."""
    stamp = pd.Timestamp(item["published_at"])
    return stamp.tz_localize("UTC") if stamp.tzinfo is None else stamp.tz_convert("UTC")


def late_news(bundle: dict[str, Any]) -> list[dict[str, Any]]:
    scheduled = (bundle.get("context") or {}).get("scheduledFor")
    if not bundle.get("reconstructed") or not scheduled:
        return []
    cutoff = pd.Timestamp(scheduled).tz_convert("UTC")
    return [item for item in bundle.get("news", []) if item.get("published_at") and _published(item) > cutoff]


def _records(frame: pd.DataFrame) -> list[dict[str, Any]]:
    def clean(value: Any) -> Any:
        if hasattr(value, "item"):
            value = value.item()
        return None if isinstance(value, float) and pd.isna(value) else value
    return [{key: clean(value) for key, value in row.items()} for row in frame.to_dict("records")]


def trim_bundle(bundle: dict[str, Any]) -> dict[str, Any]:
    """A new bundle without late news; the input is not changed. Re-runs return it as is."""
    late = late_news(bundle)
    if "newsRevision" in bundle or not late:
        return bundle
    late_ids = {id(item) for item in late}
    kept = [item for item in bundle["news"] if id(item) not in late_ids]
    frame = pd.DataFrame(kept, columns=list(bundle["news"][0].keys()))
    frame["published_at"] = pd.to_datetime(frame["published_at"])
    clusters = build_news_clusters(frame, pd.DataFrame(bundle.get("themes", [])), pd.DataFrame(bundle.get("indices", [])))
    quality = bundle.get("quality") or {}
    return {
        **bundle,
        "news": kept,
        "newsClusters": _records(clusters),
        "quality": {**quality, "news": {**(quality.get("news") or {}), "rows": len(kept), "publication_cutoff": bundle["context"]["scheduledFor"]}},
        "newsRevision": {
            "cutoff": bundle["context"]["scheduledFor"],
            "removed": late,
            "previousClusters": bundle.get("newsClusters", []),
        },
    }


def run(store: Any, output: Path, *, dry_run: bool) -> dict[str, Any]:
    index = store.load("market-reports/index.json")
    if not index:
        raise RuntimeError("Market report index is missing")
    days = [entry["displayDate"] for entry in index.get("reports", [])]
    originals = {day: store.load(f"market-reports/{day}.json") for day in days}
    missing = [day for day, bundle in originals.items() if not bundle]
    if missing:
        raise RuntimeError(f"Indexed reports are missing: {missing}")
    trimmed = {day: trim_bundle(bundle) for day, bundle in originals.items()}
    updated = sorted(day for day in days if trimmed[day] is not originals[day])
    changes = [{
        "displayDate": day,
        "cutoff": trimmed[day]["newsRevision"]["cutoff"],
        "newsBefore": len(originals[day]["news"]), "newsAfter": len(trimmed[day]["news"]),
        "clustersBefore": [row.get("headline") for row in originals[day].get("newsClusters", [])],
        "clustersAfter": [row.get("headline") for row in trimmed[day]["newsClusters"]],
        "removed": [f"{row['published_at']} {row['title']}" for row in trimmed[day]["newsRevision"]["removed"]],
    } for day in updated]
    write_json({"dryRun": dry_run, "reports": len(days), "updated": len(updated), "changes": changes}, output / "trim_news_summary.json")
    if dry_run or not updated:
        return {"dryRun": dry_run, "reports": len(days), "updated": len(updated)}
    for day in updated:
        store.stage(f"market-reports/{day}.json", trimmed[day])
    manifest = store.commit(details={"newsTrim": "scheduled publication cutoff for reconstructed reports"})
    return {"dryRun": False, "reports": len(days), "updated": len(updated), "releaseId": manifest["releaseId"]}


def main(argv: Iterable[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--output", type=Path, default=Path("action-output/trim-news"))
    args = parser.parse_args(list(argv) if argv is not None else None)
    args.output.mkdir(parents=True, exist_ok=True)
    print(json.dumps(run(ReportStore.from_environment("morning"), args.output, dry_run=args.dry_run), ensure_ascii=False))


if __name__ == "__main__":
    main()
