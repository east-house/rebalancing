import copy

from market_report_pipeline.trim_reconstructed_news import late_news, run, trim_bundle


def item(published_at, title, topic="연준·금리"):
    return {"published_at": published_at, "title": title, "source": "Reuters", "url": f"https://example.test/{title}",
            "topic": topic, "affected_assets": "", "tone": "중립", "interpretation": "", "feed": "Google News RSS", "relevance_score": 1.0}


def bundle(reconstructed=True):
    return {
        "displayDate": "2026-12-04", "marketDate": "2026-12-03", "reconstructed": reconstructed,
        "context": {"scheduledFor": "2026-12-03T22:30:00+00:00"},
        "news": [item("2026-12-03 21:00:00", "early"), item("2026-12-03 22:30:00", "on time"), item("2026-12-03 23:00:00", "late")],
        "newsClusters": [{"headline": "old"}], "themes": [], "indices": [{"name": "S&P 500", "return_1d": 0.0}],
        "quality": {"news": {"rows": 3}},
    }


def test_keeps_news_up_to_the_scheduled_publication_and_rebuilds_clusters():
    original = bundle()
    frozen = copy.deepcopy(original)

    result = trim_bundle(original)

    assert original == frozen
    assert [row["title"] for row in result["news"]] == ["early", "on time"]
    assert [row["title"] for row in result["newsRevision"]["removed"]] == ["late"]
    assert result["newsRevision"]["previousClusters"] == [{"headline": "old"}]
    assert result["newsClusters"] and all(row["headline"] in {"early", "on time"} for row in result["newsClusters"])
    assert result["quality"]["news"] == {"rows": 2, "publication_cutoff": "2026-12-03T22:30:00+00:00"}
    assert (result["displayDate"], result["marketDate"]) == ("2026-12-04", "2026-12-03")


def test_reports_built_on_their_date_and_revised_reports_stay_as_published():
    on_time = bundle(reconstructed=False)
    assert late_news(on_time) == [] and trim_bundle(on_time) is on_time
    revised = trim_bundle(bundle())
    assert trim_bundle(revised) is revised


def test_all_news_late_leaves_empty_lists():
    late_only = {**bundle(), "news": [item("2026-12-04 01:00:00", "late")]}
    result = trim_bundle(late_only)
    assert result["news"] == [] and result["newsClusters"] == []


def test_dry_run_stages_nothing(tmp_path):
    class Store:
        staged = []
        def load(self, key):
            return {"reports": [{"displayDate": "2026-12-04"}]} if key.endswith("index.json") else bundle()
        def stage(self, *args):
            self.staged.append(args)

    store = Store()
    assert run(store, tmp_path, dry_run=True) == {"dryRun": True, "reports": 1, "updated": 1}
    assert store.staged == [] and (tmp_path / "trim_news_summary.json").exists()
