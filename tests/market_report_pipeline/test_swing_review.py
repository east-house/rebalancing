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


def _day(date, state, trades, positions):
    return {"date": date, "market": {"state": state}, "account": {"trades": trades, "positions": positions}}


LEDGER_RECORDS = [
    _day("2026-12-08", "조정", [
        {"id": "2026-12-08-1", "date": "2026-12-08", "ticker": "AAA", "side": "BUY", "shares": 4, "price": 100.0, "fee": 0.4,
         "realizedPnl": 0.0, "reason": "장 시작 매수"},
    ], [{"ticker": "AAA", "setup": "돌파", "entryDate": "2026-12-08", "entryPrice": 100.0, "shares": 4, "cost": 400.4,
         "lastPrice": 101.0}]),
    _day("2026-12-09", "하락 추세", [
        {"id": "2026-12-09-1", "date": "2026-12-09", "ticker": "AAA", "side": "SELL", "shares": 2, "price": 110.0, "fee": 0.22,
         "realizedPnl": 19.58, "reason": "1차 익절"},
        {"id": "2026-12-09-2", "date": "2026-12-09", "ticker": "BBB", "side": "BUY", "shares": 1, "price": 50.0, "fee": 0.05,
         "realizedPnl": 0.0, "reason": "장 시작 매수"},
    ], [{"ticker": "AAA", "setup": "돌파", "entryDate": "2026-12-08", "entryPrice": 100.0, "shares": 2, "cost": 200.2,
         "lastPrice": 108.0},
        {"ticker": "BBB", "setup": "추세 추종", "entryDate": "2026-12-09", "entryPrice": 50.0, "shares": 1, "cost": 50.05,
         "lastPrice": 49.0}]),
    _day("2026-12-10", "하락 추세", [
        {"id": "2026-12-10-1", "date": "2026-12-10", "ticker": "AAA", "side": "SELL", "shares": 2, "price": 99.0, "fee": 0.2,
         "realizedPnl": -1.4, "reason": "손절(추적)"},
        {"id": "2026-12-10-2", "date": "2026-12-10", "ticker": "OLD", "side": "SELL", "shares": 3, "price": 20.0, "fee": 0.06,
         "realizedPnl": -6.0, "reason": "손절(50일선)"},
    ], [{"ticker": "BBB", "setup": "추세 추종", "entryDate": "2026-12-09", "entryPrice": 50.0, "shares": 1, "cost": 50.05,
         "lastPrice": 52.0}]),
]


def test_ledger_pairs_each_buy_with_its_sells_across_sessions():
    text = "\n".join(swing_review.ledger(LEDGER_RECORDS))
    # AAA: bought 12/08 in 조정, half sold 12/09, rest 12/10; realized 19.58 - 1.40 = 18.18 on a 400.40 cost.
    assert "| AAA | 돌파 | 2026-12-08 | 조정 | 100.00 | 2026-12-10 | 104.50 | +18.18 | +4.54% | 1차 익절, 손절(추적) |" in text
    # A sell whose buy predates the records is kept, with the unknown entry said plainly.
    assert "| OLD | — | 기록 이전 | — | — | 2026-12-10 | 20.00 | -6.00 | — | 손절(50일선) |" in text
    # Open positions come from the latest record, valued at its last price.
    assert "| BBB | 추세 추종 | 2026-12-09 | 하락 추세 | 50.00 | 1 | 52.00 | +1.95 | +3.90% |" in text
    assert "끝난 거래 2건: 이익 1건, 손실 1건, 실현손익 합계 +12.18" in text


def test_ledger_counts_a_trade_seen_in_two_records_once():
    duplicate = [LEDGER_RECORDS[0], {**LEDGER_RECORDS[0], "date": "2026-12-08"}]
    text = "\n".join(swing_review.ledger(duplicate))
    assert text.count("| AAA |") == 1


def test_a_lot_bought_and_sold_in_one_session_takes_its_setup_from_that_days_candidates():
    record = {**_day("2026-12-14", "하락 추세", [
        {"id": "2026-12-14-1", "date": "2026-12-14", "ticker": "RTX", "side": "BUY", "shares": 2, "price": 206.86, "fee": 0.41,
         "realizedPnl": 0.0, "reason": "장 시작 매수"},
        {"id": "2026-12-14-2", "date": "2026-12-14", "ticker": "RTX", "side": "SELL", "shares": 2, "price": 204.47, "fee": 0.41,
         "realizedPnl": -5.61, "reason": "손절(돌파 전 고점)"},
    ], []), "universe": [{"ticker": "RTX", "setup": "돌파"}]}
    assert "| RTX | 돌파 | 2026-12-14 | 하락 추세 |" in "\n".join(swing_review.ledger([record]))


def test_body_includes_the_ledger_when_records_are_given():
    text = swing_review.body(LEDGER_RECORDS[-1], "", "", None, records=LEDGER_RECORDS)
    summary = text.split("<details>")[0]
    assert "## 계좌 누적 거래" in summary and "| AAA |" in summary


def test_a_missing_backtest_is_said_plainly():
    from market_report_pipeline import swing_review as review
    text = review.body({"date": "2026-12-10", "account": {}, "market": {}}, "", "", None)
    assert review.NO_BACKTEST in text


def test_body_puts_the_current_account_period_first_when_the_backtest_has_it():
    backtest = "# t\n\n## 0. 지금 계좌 기간 (x)\n\n| now |\n\n## 1. 계좌 결과\n\n| all |\n"
    text = swing_review.body(RECORD, ANALYSIS, backtest, None).split("<details>")[0]
    assert text.index("## 규칙별 결과: 지금 계좌 기간 (계좌 시작부터)") < text.index("| now |") < text.index("## 백테스트 (일봉, 전체 기간)") < text.index("| all |")
    assert "지금 계좌 기간" not in swing_review.body(RECORD, ANALYSIS, BACKTEST, None)
