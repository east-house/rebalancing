import json

import pandas as pd
import pytest

from market_report_pipeline import issue_drafts as drafts
from market_report_pipeline.issue_sources import Sentence

DAY = pd.Timestamp("2026-12-31")
ATTACK = Sentence("1.1", "The United States attacks Havana Harbor in Cuba.", "2026 attack", "Wikipedia", "https://example.com/a", "CC BY-SA 4.0")
STORY = {"topic": "전쟁·분쟁", "headline": "미국, 쿠바 아바나항 공격", "what": "미국이 쿠바 아바나항을 공격했다.", "why": "", "next": "",
         "evidence": {"what": [ATTACK.text], "why": [], "next": []}}
ENVIRONMENT = {"GITHUB_TOKEN": "t", "GITHUB_REPOSITORY": "owner/site"}


def comment(body, association="OWNER"):
    return {"author_association": association, "body": body}


def answer(monkeypatch, comments):
    class Response:
        def raise_for_status(self):
            return None

        def json(self):
            return comments
    monkeypatch.setattr(drafts.requests, "get", lambda *args, **kwargs: Response())


def test_the_newest_owner_comment_of_the_report_date_is_read(monkeypatch):
    other = {**STORY, "headline": "나중에 고친 제목"}
    answer(monkeypatch, [
        comment(drafts.comment_body(DAY, [STORY])),
        comment(drafts.comment_body(DAY, [other])),
        comment(drafts.comment_body(DAY, [{"headline": "남이 쓴 글"}]), "NONE"),
        comment(drafts.comment_body(DAY - pd.Timedelta(1, unit="D"), [])),
    ])
    assert drafts.read_drafts(DAY, 1, ENVIRONMENT) == [other]


def test_no_comment_or_no_token_means_no_draft(monkeypatch):
    answer(monkeypatch, [comment("그냥 댓글"), None])
    assert drafts.read_drafts(DAY, 1, ENVIRONMENT) is None
    monkeypatch.setattr(drafts.requests, "get", lambda *args, **kwargs: 1 / 0)
    assert drafts.read_drafts(DAY, 1, {}) is None


@pytest.mark.parametrize("body", ["글", "```json\n{broken}\n```", '```json\n{"stories": 3}\n```'])
def test_an_unreadable_comment_is_a_value_error(body):
    with pytest.raises(ValueError):
        drafts.parse_comment(body)


def test_a_sentence_the_report_does_not_find_supports_nothing():
    assert len(drafts.briefs_from_drafts([STORY], [ATTACK])[0]) == 1
    assert drafts.briefs_from_drafts([STORY], [])[0] == []


def test_a_topic_is_used_once_and_odd_shapes_are_reported():
    briefs, problems = drafts.briefs_from_drafts([STORY, STORY, 5], [ATTACK])
    assert len(briefs) == 1
    assert problems == ["전쟁·분쟁: the topic is taken", "a story is not an object"]
    for odd in ({}, {"evidence": 3}, {**STORY, "evidence": {"what": 5}}, {**STORY, "what": 5}, {**STORY, "evidence": {"what": [[1]]}}):
        assert drafts.briefs_from_drafts([odd], [ATTACK])[0] == []


def test_collect_lists_the_period_and_check_writes_the_comment(monkeypatch, tmp_path, capsys):
    seen = {}

    def collect(news, days, start):
        seen.update(days=[f"{day:%m-%d}" for day in days], start=f"{start:%m-%d}")
        return [ATTACK], []
    monkeypatch.setattr(drafts, "collect_sentences", collect)
    listing, draft, out = tmp_path / "l.json", tmp_path / "d.json", tmp_path / "c.md"
    assert drafts.main(["collect", "--as-of", "2026-12-31", "--out", str(listing)]) == 0
    assert seen == {"days": ["12-28", "12-29", "12-30", "12-31"], "start": "12-27"}
    assert "1.1: The United States attacks" in capsys.readouterr().out

    def run(story):
        draft.write_text(json.dumps({"stories": [story]}), encoding="utf-8")
        return drafts.main(["check", "--listing", str(listing), "--draft", str(draft), "--out", str(out)])
    by_id = {**STORY, "evidence": {"what": ["1.1"]}}
    assert run({**by_id, "what": "미국이 쿠바 항구 7곳을 공격했다."}) == 1
    assert "a number is not in the source" in capsys.readouterr().out and not out.exists()
    assert run(by_id) == 0
    assert drafts.briefs_from_drafts(drafts.parse_comment(out.read_text(encoding="utf-8")), [ATTACK])[0][0]["headline"] == STORY["headline"]


def test_no_report_is_due_at_the_weekend(monkeypatch, tmp_path):
    monkeypatch.setattr(drafts, "collect_sentences", lambda *args: 1 / 0)
    assert drafts.main(["collect", "--as-of", "2027-01-02", "--out", str(tmp_path / "l.json")]) == 0
    assert not (tmp_path / "l.json").exists()
