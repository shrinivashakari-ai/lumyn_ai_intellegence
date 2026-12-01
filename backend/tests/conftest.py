import pytest


@pytest.fixture(autouse=True)
def isolate_intelligence_diagnostics_writes(monkeypatch):
    from app.api.routes import intelligence

    monkeypatch.setattr(
        intelligence,
        "_record_intelligence_interaction",
        lambda *args, **kwargs: None,
    )
