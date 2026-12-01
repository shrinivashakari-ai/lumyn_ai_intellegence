import pytest

from app import installation_config
from app.crud.installation_settings import (
    DEFAULT_INGEST_URL,
    SETTING_KEY_MONITORING_INGEST_URL,
)


@pytest.fixture(autouse=True)
def clear_ingest_url_cache(monkeypatch):
    installation_config.invalidate_installation_string_cache(
        [SETTING_KEY_MONITORING_INGEST_URL]
    )
    monkeypatch.delenv("MONITORING_INGEST_URL", raising=False)
    monkeypatch.delenv("LMS_API_PORT", raising=False)
    yield
    installation_config.invalidate_installation_string_cache(
        [SETTING_KEY_MONITORING_INGEST_URL]
    )


def test_monitoring_ingest_url_uses_runtime_api_port_when_unset(
    monkeypatch,
):
    monkeypatch.setattr(
        installation_config,
        "_read_string_from_db",
        lambda _key: (None, True),
    )
    monkeypatch.setenv("LMS_API_PORT", "8008")

    assert (
        installation_config.get_monitoring_ingest_url()
        == "http://127.0.0.1:8008/monitoring/ingest"
    )


@pytest.mark.parametrize(
    "configured_url",
    [
        DEFAULT_INGEST_URL,
        "http://127.0.0.1:8123/monitoring/ingest",
    ],
)
def test_saved_monitoring_ingest_url_overrides_runtime_port(
    monkeypatch,
    configured_url,
):
    monkeypatch.setattr(
        installation_config,
        "_read_string_from_db",
        lambda _key: (configured_url, True),
    )
    monkeypatch.setenv("LMS_API_PORT", "8008")

    assert installation_config.get_monitoring_ingest_url() == configured_url


def test_environment_monitoring_ingest_url_overrides_database(
    monkeypatch,
):
    monkeypatch.setattr(
        installation_config,
        "_read_string_from_db",
        lambda _key: ("http://127.0.0.1:8123/monitoring/ingest", True),
    )
    monkeypatch.setenv(
        "MONITORING_INGEST_URL",
        "http://127.0.0.1:8999/monitoring/ingest",
    )
    monkeypatch.setenv("LMS_API_PORT", "8008")

    assert installation_config.get_monitoring_ingest_url() == (
        "http://127.0.0.1:8999/monitoring/ingest"
    )


@pytest.mark.parametrize("runtime_port", ["0", "65536", "invalid"])
def test_invalid_runtime_api_port_is_rejected(monkeypatch, runtime_port):
    monkeypatch.setattr(
        installation_config,
        "_read_string_from_db",
        lambda _key: (None, True),
    )
    monkeypatch.setenv("LMS_API_PORT", runtime_port)

    with pytest.raises(RuntimeError, match="LMS_API_PORT must be a valid TCP port"):
        installation_config.get_monitoring_ingest_url()
