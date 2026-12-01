
"""Security response headers for Lumyn API (:8000) and packaged UI (:3000)."""

from __future__ import annotations

import ipaddress
import re
from typing import Iterable

_HOST_RE = re.compile(r"^[A-Za-z0-9.-]{1,253}$")
_IPV6_RE = re.compile(r"^[0-9A-Fa-f:.]+$")
_API_PORT = 8000
_LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}

API_SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": (
        "accelerometer=(), camera=(), geolocation=(), gyroscope=(), "
        "magnetometer=(), microphone=(), payment=(), usb=()"
    ),
    "X-Permitted-Cross-Domain-Policies": "none",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cross-Origin-Embedder-Policy": "unsafe-none",
    "Content-Security-Policy": (
        "default-src 'none'; "
        "frame-ancestors 'none'; "
        "base-uri 'none'; "
        "form-action 'none'"
    ),
}

UI_STATIC_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": (
        "accelerometer=(), camera=(), geolocation=(), gyroscope=(), "
        "magnetometer=(), microphone=(), payment=(), usb=()"
    ),
    "X-Permitted-Cross-Domain-Policies": "none",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "unsafe-none",
}


def _split_host(raw: str | None) -> tuple[str, bool]:
    """Return the host without an optional port or IPv6 brackets."""
    value = (raw or "").strip()
    if not value or "," in value:
        return "", False

    if value.startswith("["):
        closing = value.find("]")
        if closing < 0:
            return "", True
        suffix = value[closing + 1 :]
        if suffix:
            port = suffix[1:]
            if (
                not suffix.startswith(":")
                or not port.isascii()
                or not port.isdigit()
                or len(port) > 5
                or not 1 <= int(port) <= 65535
            ):
                return "", True
        return value[1:closing], True

    if value.count(":") > 1:
        return value, True
    if ":" in value:
        host, port = value.rsplit(":", 1)
        if (
            not port.isascii()
            or not port.isdigit()
            or len(port) > 5
            or not 1 <= int(port) <= 65535
        ):
            return "", False
        return host, False
    return value, False


def _safe_host(raw: str | None) -> str:
    """Return a validated host, or an empty string when it is malformed."""
    host, is_ipv6 = _split_host(raw)
    if is_ipv6:
        if not _IPV6_RE.fullmatch(host):
            return ""
        try:
            ipaddress.IPv6Address(host)
        except ipaddress.AddressValueError:
            return ""
        return host
    if not _HOST_RE.fullmatch(host) or ".." in host:
        return ""
    if host.startswith(".") or host.endswith(".."):
        return ""
    return host


def _csp_api_sources(raw: str | None) -> list[str]:
    _, is_ipv6 = _split_host(raw)
    safe = _safe_host(raw)
    if not safe:
        return []
    name = f"[{safe}]" if is_ipv6 else safe
    return [f"http://{name}:{_API_PORT}", f"ws://{name}:{_API_PORT}"]


def _is_trustworthy_origin(host: str | None, scheme: str = "http") -> bool:
    if (scheme or "").lower() == "https":
        return True
    safe = _safe_host(host)
    if not safe:
        return False
    if safe.lower().rstrip(".") == "localhost":
        return True
    try:
        address = ipaddress.ip_address(safe)
    except ValueError:
        return safe.lower() in _LOOPBACK_HOSTS
    return address.is_loopback


def frontend_csp(
    request_host: str | None = None,
    style_nonce: str | None = None,
) -> str:
    """CSP for the locally packaged SPA."""

    if style_nonce and not re.fullmatch(r"[A-Za-z0-9_-]+", style_nonce):
        raise ValueError("style_nonce contains characters that are not valid in a CSP nonce")

    sources = _csp_api_sources(request_host)
    http_sources = [source for source in sources if source.startswith("http://")]
    connect = " ".join(["'self'", *sources])
    images = " ".join(["'self'", "data:", "blob:", *http_sources])
    style_src = (
        f"style-src 'self' 'nonce-{style_nonce}'"
        if style_nonce
        else "style-src 'self' 'unsafe-inline'"
    )

    return (
        "default-src 'self'; "
        "script-src 'self'; "
        f"{style_src}; "
        "style-src-attr 'unsafe-inline'; "
        f"img-src {images}; "
        "font-src 'self' data:; "
        f"connect-src {connect}; "
        "frame-ancestors 'self'; "
        "base-uri 'self'; "
        "object-src 'none'; "
        "form-action 'self'; "
        "navigate-to 'self'"
    )


def frontend_security_headers(
    request_host: str | None = None,
    style_nonce: str | None = None,
) -> Iterable[tuple[str, str]]:
    headers = dict(UI_STATIC_HEADERS)
    headers["Cross-Origin-Opener-Policy"] = "same-origin"
    headers["Content-Security-Policy"] = frontend_csp(
        request_host, style_nonce
    )
    return headers.items()


SWAGGER_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; "
    "base-uri 'none'; "
    "object-src 'none'; "
    "form-action 'self'"
)


class SecurityHeadersMiddleware:
    """Pure ASGI middleware for API security headers."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):

        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")

        async def send_wrapper(message):

            if message.get("type") == "http.response.start":

                raw = list(message.get("headers") or [])

                kept = [
                    (key, value)
                    for key, value in raw
                    if key.lower() not in {
                        b"server",
                        b"x-powered-by",
                        b"content-security-policy",
                    }
                ]

                headers = dict(API_SECURITY_HEADERS)

                # Swagger documentation gets a dedicated CSP.
                if path in {"/docs", "/redoc"} or path.startswith("/static/swagger/"):
                    headers["Content-Security-Policy"] = SWAGGER_CSP

                existing = {key.lower() for key, _ in kept}

                for name, value in headers.items():
                    key = name.lower().encode("latin-1")

                    if key not in existing:
                        kept.append(
                            (key, value.encode("latin-1"))
                        )

                message["headers"] = kept

            await send(message)

        await self.app(scope, receive, send_wrapper)
