"""Conservative per-IP limiter for login. Does not flood-test callers."""
from __future__ import annotations

import ipaddress
import os
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request

_LOCK = threading.Lock()
_HITS: dict[tuple[str, str], deque[float]] = defaultdict(deque)
_ACCOUNT_FAILS: dict[str, deque[float]] = defaultdict(deque)
ACCOUNT_WINDOW_SEC = 900.0
ACCOUNT_MAX_FAILS = 10
WINDOW_SEC = 300.0
MAX_HITS = 20
MUTATION_WINDOW_SEC = 60.0
MUTATION_MAX_HITS = 30


def _trusted_proxies() -> set[str]:
    raw = os.environ.get("TRUSTED_PROXIES", "")
    return {p.strip() for p in raw.split(",") if p.strip()}


def _valid_ip(value: str) -> bool:
    try:
        ipaddress.ip_address(value)
        return True
    except ValueError:
        return False


def _client_host(request: Request) -> str:
    """Peer address, or the forwarded client address when the peer is a trusted proxy."""
    host = ""
    if request.client is not None:
        host = request.client.host or ""
    if host and host in _trusted_proxies():
        cf = (request.headers.get("cf-connecting-ip") or "").strip()
        if _valid_ip(cf):
            return cf
        # Walk X-Forwarded-For right to left, skipping trusted hops.
        trusted = _trusted_proxies()
        hops = [h.strip() for h in (request.headers.get("x-forwarded-for") or "").split(",") if h.strip()]
        for hop in reversed(hops):
            if hop not in trusted and _valid_ip(hop):
                return hop
    return host or "unknown"


def _enforce(request: Request, bucket: str, window_sec: float, max_hits: int, detail: str) -> None:
    now = time.monotonic()
    with _LOCK:
        q = _HITS[(bucket, _client_host(request))]
        while q and now - q[0] > window_sec:
            q.popleft()
        if len(q) >= max_hits:
            raise HTTPException(status_code=429, detail=detail)
        q.append(now)


def enforce_login_rate_limit(request: Request, username: str | None = None) -> None:
    _enforce(request, "login", WINDOW_SEC, MAX_HITS, "Too many login attempts")
    if username:
        now = time.monotonic()
        with _LOCK:
            q = _ACCOUNT_FAILS[username.strip().lower()]
            while q and now - q[0] > ACCOUNT_WINDOW_SEC:
                q.popleft()
            if len(q) >= ACCOUNT_MAX_FAILS:
                raise HTTPException(status_code=429, detail="Too many login attempts")


def record_login_failure(username: str) -> None:
    with _LOCK:
        _ACCOUNT_FAILS[username.strip().lower()].append(time.monotonic())


def clear_login_failures(username: str) -> None:
    with _LOCK:
        _ACCOUNT_FAILS.pop(username.strip().lower(), None)


def enforce_mutation_rate_limit(request: Request) -> None:
    """Limit discovery and schedule changes. Login stays on its own counter."""
    _enforce(request, "mutation", MUTATION_WINDOW_SEC, MUTATION_MAX_HITS, "Too many requests")
