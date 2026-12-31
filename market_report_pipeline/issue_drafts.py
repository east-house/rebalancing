"""Korean issue drafts: written each report morning by a cloud scheduled task, read by the report.

Before the report starts, the task lists today's sourced sentences (``collect``), writes up to three
issues naming the sentence ids it used, and ``check`` turns them into a comment for the drafts issue
on GitHub. The report reads the newest comment for its own date and tests it again against the
sentences it collects itself, so a comment can only shorten what is published, not add a source.
The repository is public: only comments by its owner are read.

    python -m market_report_pipeline.issue_drafts collect --out listing.json
    python -m market_report_pipeline.issue_drafts check --listing listing.json --draft draft.json --out comment.md
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
from collections.abc import Mapping, Sequence
from dataclasses import asdict
from pathlib import Path
from typing import Any

import pandas as pd
import requests

from .issue_checks import FIELDS, TOPICS, checked_brief
from .issue_sources import Sentence, collect_sentences
from .report_time import expected_market_date, korean_today

LOGGER = logging.getLogger(__name__)

MAX_ISSUES = 3
#: Days before the market date whose event pages are read: a weekend event still moves Monday.
EVENT_DAYS_BEFORE_MARKET = 2
#: The task runs before the report's own news collection; the listing then holds the open sources only.
RELEASE_DAYS_BEFORE_MARKET = 3
TIMEOUT_SECONDS = 20
COMMENTS_PER_PAGE = 100
COMMENTS_URL = "https://api.github.com/repos/{repository}/issues/{issue}/comments"
SATURDAY = 5


def event_days(as_of: pd.Timestamp, market_date: pd.Timestamp) -> list[pd.Timestamp]:
    return list(pd.date_range(market_date - pd.Timedelta(EVENT_DAYS_BEFORE_MARKET, unit="D"), as_of, freq="D"))


def marker(as_of: pd.Timestamp) -> str:
    return f"<!-- issue-briefs {as_of:%Y-%m-%d} -->"


def comment_body(as_of: pd.Timestamp, stories: Sequence[dict[str, Any]]) -> str:
    block = json.dumps({"stories": stories}, ensure_ascii=False, indent=1)
    return f"{marker(as_of)}\n## {as_of:%Y-%m-%d} 시장 이슈 문장\n\n```json\n{block}\n```\n"


def parse_comment(body: str) -> list[Any]:
    """The stories of a comment; ValueError when it holds none that can be read."""
    block = re.search(r"```json\s*(\{.*\})\s*```", body, flags=re.S)
    data = json.loads(block.group(1)) if block else None
    if not isinstance(data, dict) or not isinstance(data.get("stories"), list):
        raise ValueError("the comment holds no stories")
    return data["stories"]


def owner_comment(comments: Sequence[Any], as_of: pd.Timestamp) -> str | None:
    """The newest comment for the report date written by the repository's owner."""
    bodies = [comment["body"] for comment in comments if isinstance(comment, dict)
              and comment.get("author_association") == "OWNER" and str(comment.get("body") or "").startswith(marker(as_of))]
    return bodies[-1] if bodies else None


def read_drafts(as_of: pd.Timestamp, issue: int, environment: Mapping[str, str] | None = None) -> list[Any] | None:
    """The stories drafted for ``as_of``; None when there are none or GitHub is not configured."""
    values = os.environ if environment is None else environment
    token, repository = values.get("GITHUB_TOKEN", ""), values.get("GITHUB_REPOSITORY", "")
    if not token or not repository:
        return None
    since = (as_of - pd.Timedelta(1, unit="D")).strftime("%Y-%m-%dT00:00:00Z")
    response = requests.get(COMMENTS_URL.format(repository=repository, issue=issue), timeout=TIMEOUT_SECONDS,
                            params={"since": since, "per_page": COMMENTS_PER_PAGE},
                            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
    response.raise_for_status()
    body = owner_comment(response.json(), as_of)
    return parse_comment(body) if body else None


def _text(value: Any) -> str:
    return " ".join(value.split()) if isinstance(value, str) else ""


def briefs_from_drafts(stories: Sequence[Any], sentences: Sequence[Sentence]) -> tuple[list[dict[str, Any]], list[str]]:
    """The drafted issues that pass the checks, and what was wrong. A story's ``evidence`` quotes the
    English sentences; one that is no longer among ``sentences`` supports nothing."""
    known = {sentence.text: sentence for sentence in sentences}
    briefs: list[dict[str, Any]] = []
    problems: list[str] = []
    for story in stories[:MAX_ISSUES]:
        if not isinstance(story, dict):
            problems.append("a story is not an object")
            continue
        quoted = story.get("evidence") if isinstance(story.get("evidence"), dict) else {}
        evidence = {field: [known[text] for text in quoted.get(field) or [] if isinstance(text, str) and text in known]
                    if isinstance(quoted.get(field), list) else [] for field in FIELDS}
        brief, found = checked_brief(story.get("topic"), {name: _text(story.get(name)) for name in ("headline", *FIELDS)}, evidence)
        problems.extend(found)
        if brief and any(other["topic"] == brief["topic"] for other in briefs):
            problems.append(f"{brief['topic']}: the topic is taken")
        elif brief:
            briefs.append(brief)
    return briefs, problems


def quoted_stories(stories: Sequence[Any], sentences: Sequence[Sentence]) -> list[Any]:
    """The task's draft names sentence ids; the comment quotes the sentences themselves, because the
    report numbers its own list anew."""
    texts = {sentence.id: sentence.text for sentence in sentences}
    return [{**story, "evidence": {field: [texts[str(key)] for key in (story.get("evidence") or {}).get(field) or [] if str(key) in texts]
                                   for field in FIELDS}} if isinstance(story, dict) else story for story in stories]


def collect(as_of: pd.Timestamp, out: Path) -> int:
    if as_of.weekday() >= SATURDAY:
        print(f"{as_of:%Y-%m-%d}: no report is due today")
        return 0
    market_date = expected_market_date(as_of)
    days = event_days(as_of, market_date)
    sentences, failures = collect_sentences([], days, market_date - pd.Timedelta(RELEASE_DAYS_BEFORE_MARKET, unit="D"))
    listing = {"as_of": f"{as_of:%Y-%m-%d}", "sentences": [asdict(sentence) for sentence in sentences]}
    out.write_text(json.dumps(listing, ensure_ascii=False), encoding="utf-8")
    print(f"Report date {as_of:%Y-%m-%d}. Period: {days[0]:%Y-%m-%d} to {days[-1]:%Y-%m-%d}. Failed sources: {failures or 'none'}")
    print("Topics: " + ", ".join(TOPICS))
    page = None
    for sentence in sentences:
        if sentence.title != page:
            page = sentence.title
            print(f"\n# {page} ({sentence.publisher})")
        print(f"{sentence.id}: {sentence.text}")
    return 0 if sentences else 1


def check(listing_path: Path, draft_path: Path, out: Path) -> int:
    listing = json.loads(listing_path.read_text(encoding="utf-8"))
    sentences = [Sentence(**row) for row in listing["sentences"]]
    stories = quoted_stories(json.loads(draft_path.read_text(encoding="utf-8"))["stories"], sentences)
    briefs, problems = briefs_from_drafts(stories, sentences)
    for problem in problems:
        print(f"PROBLEM {problem}")
    if problems or not briefs:
        print("Not written: fix the draft and check again.")
        return 1
    out.write_text(comment_body(pd.Timestamp(listing["as_of"]), stories), encoding="utf-8")
    print(f"{len(briefs)} issue(s) pass; comment written to {out}")
    return 0


def main(arguments: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    listing = commands.add_parser("collect")
    listing.add_argument("--as-of", help="Korean report date; today when left out")
    listing.add_argument("--out", type=Path, required=True)
    checking = commands.add_parser("check")
    for name in ("--listing", "--draft", "--out"):
        checking.add_argument(name, type=Path, required=True)
    args = parser.parse_args(arguments)
    if args.command == "collect":
        return collect(pd.Timestamp(args.as_of or korean_today()), args.out)
    return check(args.listing, args.draft, args.out)


if __name__ == "__main__":
    raise SystemExit(main())
