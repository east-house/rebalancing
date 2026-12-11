import json

from market_report_pipeline import swing_analysis, swing_review

RECORD = {
    "date": "2026-12-10",
    "market": {"state": "하락 추세", "sizeMultiplier": 0.25},
    "account": {
        "summary": {"equity": 9768.25, "returnRate": -0.0232, "cash": 3451.6, "positions": 6},
        "trades": [
            {"date": "2026-12-09", "ticker": "DIS", "side": "BUY", "shares": 3, "price": 133.75, "realizedPnl": 0.0, "reason": "장 시작 매수"},
            {"date": "2026-12-10", "ticker": "PG", "side": "SELL", "shares": 11, "price": 173.7962, "realizedPnl": -45.65, "reason": "손절(돌파 전 고점)"},
        ],
    },
    "universe": [{"ticker": "PG", "priority": True, "account": {"skipped": "이미 보유 중"}},
                 {"ticker": "CIBR", "priority": False, "account": {"skipped": None}}],
}
ANALYSIS = "# 분석\n\n### 1. 우선 후보\n\n| a |\n|---|\n\n### 2. 전체\n\nrest\n"
BACKTEST = "# 백테스트\n\n## 1. 계좌 결과\n\n| b |\n|---|\n\n## 2. 상태별\n\nmore\n"


def test_body_shows_only_the_sessions_trades_and_the_first_tables():
    text = swing_review.body(RECORD, ANALYSIS, BACKTEST, "https://example.test/run/1")
    assert "| 매도 | PG | 11 | 173.80 | -45.65 | 손절(돌파 전 고점) |" in text
    summary = text.split("<details>")[0]
    assert "DIS" not in summary
    assert "PG(이미 보유 중)" in summary and "CIBR" not in summary
    assert "| a |" in summary and "| b |" in summary and "rest" not in summary and "more" not in summary
    assert "https://example.test/run/1" in text and swing_review.title(RECORD) == "스윙 복기 2026-12-10"


def test_a_session_without_trades_says_so():
    record = {**RECORD, "account": {**RECORD["account"], "trades": []}}
    assert "| — | 거래 없음 | | | | |" in swing_review.body(record, "", "", None)


def test_main_writes_the_body_and_title(tmp_path):
    records = tmp_path / "records"
    records.mkdir()
    (records / "2026-12-10.json").write_text(json.dumps(RECORD, ensure_ascii=False), encoding="utf-8")
    (tmp_path / "a.md").write_text(ANALYSIS, encoding="utf-8")
    swing_review.main(["--records", str(records), "--analysis", str(tmp_path / "a.md"), "--backtest", str(tmp_path / "none.md"),
                       "--out", str(tmp_path / "body.md"), "--title-out", str(tmp_path / "title.txt")])
    assert (tmp_path / "title.txt").read_text(encoding="utf-8") == "스윙 복기 2026-12-10"
    assert swing_review.NO_BACKTEST in (tmp_path / "body.md").read_text(encoding="utf-8")


def test_mirror_copies_only_accepted_new_or_changed_objects(tmp_path):
    store = {"report-publications/swing/current.json": json.dumps({"objects": {
        "swing-research/sessions/2026-12-10.json": {"key": "obj/a", "sha256": "aaa"},
        "swing-reports/index.json": {"key": "obj/b", "sha256": "bbb"}}}).encode(), "obj/a": b"{}"}
    reads = []

    def read(key):
        reads.append(key)
        return store[key]

    def accept(logical):
        return logical.startswith("swing-research/")

    assert swing_analysis.mirror(tmp_path, read, "swing", accept) == 1
    assert (tmp_path / "2026-12-10.json").read_bytes() == b"{}" and "obj/b" not in reads
    assert swing_analysis.mirror(tmp_path, read, "swing", accept) == 0


def test_a_missing_backtest_is_said_plainly():
    from market_report_pipeline import swing_review as review
    text = review.body({"date": "2026-12-10", "account": {}, "market": {}}, "", "", None)
    assert review.NO_BACKTEST in text
