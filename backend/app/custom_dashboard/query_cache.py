"""Query result cache for custom dashboard analytics (Phase 5.5)."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import time
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Protocol

from app.custom_dashboard.query_guardrails import parse_time_range
from app.custom_dashboard.query_permissions import QueryAccessContext
from app.custom_dashboard.schemas import DashboardQueryRequest, DashboardQueryResult

logger = logging.getLogger(__name__)

LIVE_CACHE_TTL_SECONDS = 300
HISTORICAL_CACHE_TTL_SECONDS = 3600
MEMORY_CACHE_MAX_ENTRIES = 2048


@dataclass(frozen=True)
class CacheEntry:
    result: DashboardQueryResult
    expires_at: float


class CacheBackend(Protocol):
    def get(self, key: str) -> CacheEntry | None: ...

    def set(self, key: str, entry: CacheEntry) -> None: ...


class InMemoryQueryCache:
    def __init__(self, *, max_entries: int = MEMORY_CACHE_MAX_ENTRIES) -> None:
        self._store: dict[str, CacheEntry] = {}
        self._max_entries = max_entries

    def get(self, key: str) -> CacheEntry | None:
        entry = self._store.get(key)
        if entry is None:
            return None
        if entry.expires_at <= time.time():
            self._store.pop(key, None)
            return None
        return entry

    def set(self, key: str, entry: CacheEntry) -> None:
        if len(self._store) >= self._max_entries:
            oldest_key = min(self._store.items(), key=lambda item: item[1].expires_at)[0]
            self._store.pop(oldest_key, None)
        self._store[key] = entry


class RedisQueryCache:
    def __init__(self, redis_url: str) -> None:
        import redis

        self._client = redis.from_url(redis_url, decode_responses=True)

    def get(self, key: str) -> CacheEntry | None:
        try:
            raw = self._client.get(key)
            if not raw:
                return None
            payload = json.loads(raw)
            expires_at = float(payload["expires_at"])
            if expires_at <= time.time():
                self._client.delete(key)
                return None
            result = DashboardQueryResult.model_validate(payload["result"])
            return CacheEntry(result=result, expires_at=expires_at)
        except Exception as exc:
            logger.warning("Redis query cache get failed: %s", exc)
            return None

    def set(self, key: str, entry: CacheEntry) -> None:
        try:
            ttl = max(1, int(entry.expires_at - time.time()))
            payload = {
                "expires_at": entry.expires_at,
                "result": entry.result.model_dump(),
            }
            self._client.setex(key, ttl, json.dumps(payload, default=str))
        except Exception as exc:
            logger.warning("Redis query cache set failed: %s", exc)


def _scope_fingerprint(access: QueryAccessContext) -> dict[str, Any]:
    if access.allowed_area_ids is None:
        return {"scope": "all"}
    return {
        "scope": "restricted",
        "area_ids": sorted(access.allowed_area_ids),
        "processor_ids": sorted(access.allowed_processor_ids or []),
        "floor_ids": sorted(access.allowed_floor_ids or []),
    }


def _request_fingerprint(request: DashboardQueryRequest) -> dict[str, Any]:
    ranking_fp = None
    if request.ranking is not None and request.ranking.enabled:
        ranking_fp = {
            "enabled": True,
            "direction": request.ranking.direction,
            "limit": request.ranking.limit,
            "metric_key": request.ranking.metric_key,
        }

    return {
        "dataset": request.dataset,
        "metrics": [
            {
                "name": metric.name,
                "aggregation": metric.aggregation,
            }
            for metric in request.metrics
        ],
        "dimensions": list(request.dimensions or []),
        "filters": request.filters or {},
        "time_range": (
            request.time_range.model_dump(by_alias=True)
            if request.time_range is not None
            else None
        ),
        "start_date": request.start_date,
        "end_date": request.end_date,
        "granularity": request.granularity,
        "ranking": ranking_fp,
    }


def build_query_cache_key(
    user_id: int,
    access: QueryAccessContext,
    request: DashboardQueryRequest,
) -> str:
    payload = {
        "user_id": user_id,
        "user_scope": _scope_fingerprint(access),
        **_request_fingerprint(request),
    }
    digest = hashlib.sha256(
        json.dumps(payload, sort_keys=True, default=str).encode("utf-8")
    ).hexdigest()
    return f"custom_dashboard:query:{digest}"


def _end_date_from_request(request: DashboardQueryRequest) -> date | None:
    parsed = parse_time_range(request)
    if parsed is None:
        return None
    end = parsed.end
    if isinstance(end, datetime):
        return end.date()
    return end


def resolve_cache_ttl_seconds(request: DashboardQueryRequest) -> int:
    granularity = str(request.granularity or "day").lower()
    end_date = _end_date_from_request(request)
    today = date.today()

    if granularity == "hour":
        return LIVE_CACHE_TTL_SECONDS

    if end_date is not None and end_date < today:
        return HISTORICAL_CACHE_TTL_SECONDS

    if end_date == today:
        return LIVE_CACHE_TTL_SECONDS

    return LIVE_CACHE_TTL_SECONDS


class QueryResultCache:
    def __init__(self, backend: CacheBackend | None = None) -> None:
        self._backend = backend or _build_default_backend()

    def get(
        self,
        user_id: int,
        access: QueryAccessContext,
        request: DashboardQueryRequest,
    ) -> DashboardQueryResult | None:
        key = build_query_cache_key(user_id, access, request)
        entry = self._backend.get(key)
        if entry is None:
            return None
        return entry.result.model_copy(update={"cache_hit": True})

    def set(
        self,
        user_id: int,
        access: QueryAccessContext,
        request: DashboardQueryRequest,
        result: DashboardQueryResult,
        *,
        ttl_seconds: int | None = None,
    ) -> None:
        ttl = ttl_seconds if ttl_seconds is not None else resolve_cache_ttl_seconds(request)
        key = build_query_cache_key(user_id, access, request)
        entry = CacheEntry(
            result=result.model_copy(update={"cache_hit": False}),
            expires_at=time.time() + ttl,
        )
        self._backend.set(key, entry)


def _build_default_backend() -> CacheBackend:
    redis_url = os.getenv("REDIS_URL") or os.getenv("CUSTOM_DASHBOARD_REDIS_URL")
    if redis_url:
        try:
            return RedisQueryCache(redis_url)
        except Exception as exc:
            logger.warning("Falling back to in-memory query cache: %s", exc)
    return InMemoryQueryCache()


_query_cache: QueryResultCache | None = None


def get_query_cache() -> QueryResultCache:
    global _query_cache
    if _query_cache is None:
        _query_cache = QueryResultCache()
    return _query_cache


def reset_query_cache_for_tests() -> None:
    global _query_cache
    _query_cache = QueryResultCache(backend=InMemoryQueryCache())
