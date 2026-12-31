import pytest


@pytest.fixture(autouse=True)
def no_real_meritz(monkeypatch):
    """CI runs these tests with the Meritz secrets set; tests opt in with fake credentials instead."""
    monkeypatch.delenv("MERITZ_APP_KEY", raising=False)
    monkeypatch.delenv("MERITZ_APP_SECRET", raising=False)
    monkeypatch.delenv("CLOUDFLARE_AI_TOKEN", raising=False)
