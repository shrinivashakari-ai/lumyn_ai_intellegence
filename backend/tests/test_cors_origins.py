import pytest
from starlette.applications import Starlette
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import PlainTextResponse
from starlette.testclient import TestClient

from app.cors_config import (
    LOOPBACK_UI_ORIGINS,
    LUMYN_UI_ORIGIN,
    require_cors_allowed_origins,
)


def test_configured_origins_are_merged_with_lumyn_and_loopback(monkeypatch):
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", LUMYN_UI_ORIGIN)

    origins = require_cors_allowed_origins()

    assert LUMYN_UI_ORIGIN in origins
    assert set(LOOPBACK_UI_ORIGINS).issubset(origins)
    assert "*" not in origins


def test_explicit_origin_override_is_preserved():
    lan_origin = "http://192.168.1.209:3000"

    origins = require_cors_allowed_origins(raw=lan_origin)

    assert origins == [lan_origin]


@pytest.mark.parametrize("configured", [None, ""])
def test_empty_environment_keeps_only_lumyn_and_loopback(monkeypatch, configured):
    if configured is None:
        monkeypatch.delenv("CORS_ALLOWED_ORIGINS", raising=False)
    else:
        monkeypatch.setenv("CORS_ALLOWED_ORIGINS", configured)

    origins = require_cors_allowed_origins()

    assert origins == [LUMYN_UI_ORIGIN, *LOOPBACK_UI_ORIGINS]
    assert "*" not in origins


def test_wildcard_configuration_is_rejected(monkeypatch):
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", "*")

    with pytest.raises(ValueError, match="must not contain a wildcard"):
        require_cors_allowed_origins()


def _cors_test_client(origins):
    async def endpoint(request):
        return PlainTextResponse("ok")

    app = Starlette()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type"],
    )
    app.add_route("/{path:path}", endpoint, methods=["GET", "POST"])
    return TestClient(app)


@pytest.mark.parametrize("origin", [LUMYN_UI_ORIGIN, *LOOPBACK_UI_ORIGINS])
def test_preflight_allows_product_ui_origins(origin, monkeypatch):
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", "")
    origins = require_cors_allowed_origins()
    with _cors_test_client(origins) as client:
        response = client.options(
            "/auth/login",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin


def test_foreign_origin_is_rejected_without_allow_origin_header(monkeypatch):
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", "")
    origins = require_cors_allowed_origins()
    assert "http://evil.example:3000" not in origins

    with _cors_test_client(origins) as client:
        response = client.options(
            "/auth/login",
            headers={
                "Origin": "http://evil.example:3000",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )

    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers
