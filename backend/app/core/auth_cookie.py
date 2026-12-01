"""HttpOnly session cookie for the SPA, plus the CSRF origin check that goes with it.

The JWT is set as an HttpOnly cookie on login so page scripts (and any XSS) cannot read it.
Non-browser clients can still send ``Authorization: Bearer`` unless AUTH_ALLOW_BEARER=false.
"""
from __future__ import annotations

import os
from typing import Optional
from urllib.parse import urlparse

from fastapi import HTTPException, Request, Response, WebSocket

from app.core.security import ACCESS_TOKEN_EXPIRE_MINUTES

COOKIE_NAME = "lutron_session"
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def _flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def bearer_allowed() -> bool:
    return _flag("AUTH_ALLOW_BEARER", True)


def return_token_in_body() -> bool:
    return _flag("AUTH_RETURN_TOKEN_IN_BODY", False)


def _samesite() -> str:
    value = os.environ.get("AUTH_COOKIE_SAMESITE", "strict").strip().lower()
    return value if value in {"strict", "lax", "none"} else "strict"


def _secure(request: Request) -> bool:
    override = os.environ.get("AUTH_COOKIE_SECURE")
    if override is not None:
        return override.strip().lower() in {"1", "true", "yes", "on"}
    if request.url.scheme == "https":
        return True
    return (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower() == "https"


def set_session_cookie(response: Response, request: Request, token: str) -> None:
    samesite = _samesite()
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        httponly=True,
        secure=_secure(request) or samesite == "none",
        samesite=samesite,
        path="/",
    )


def session_hint(token: str) -> str:
    """Unsigned copy of the JWT (real claims, dummy signature) for the SPA to read role/exp.

    It cannot authenticate: the signature is invalid, so the server rejects it.
    """
    parts = token.split(".")
    if len(parts) != 3:
        return ""
    return f"{parts[0]}.{parts[1]}.session-hint"


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE_NAME, path="/")


def _allowed_origins() -> set[str]:
    from app.cors_config import require_cors_allowed_origins

    return {o.rstrip("/").lower() for o in require_cors_allowed_origins()}


def origin_is_trusted(origin: Optional[str], host: Optional[str]) -> bool:
    """True only for an explicit same-origin or configured HTTP(S) origin."""
    if not origin:
        return False
    origin = origin.rstrip("/").lower()
    if origin in _allowed_origins():
        return True
    parsed = urlparse(origin)
    return (
        parsed.scheme in {"http", "https"}
        and bool(parsed.netloc)
        and not parsed.username
        and not parsed.password
        and bool(host)
        and parsed.netloc == host.lower()
    )


def _origin_of(headers) -> Optional[str]:
    origin = headers.get("origin")
    if origin:
        return origin
    referer = headers.get("referer")
    if referer:
        parsed = urlparse(referer)
        if parsed.scheme and parsed.netloc:
            return f"{parsed.scheme}://{parsed.netloc}"
    return None


def enforce_csrf(request: Request) -> None:
    """Cookie-authenticated unsafe requests must come from a trusted origin."""
    if request.method.upper() not in UNSAFE_METHODS:
        return
    if not origin_is_trusted(_origin_of(request.headers), request.headers.get("host")):
        raise HTTPException(status_code=403, detail="Cross-site request rejected")


def websocket_origin_ok(websocket: WebSocket) -> bool:
    return origin_is_trusted(websocket.headers.get("origin"), websocket.headers.get("host"))
