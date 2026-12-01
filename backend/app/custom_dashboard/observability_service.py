"""Internal observability over dashboard_query_log (Phase 7)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.custom_dashboard.governance_constants import ADMIN_ROLES
from app.custom_dashboard.query_logging import DashboardQueryLog, SLOW_QUERY_THRESHOLD_MS
from app.models.user_model import User


def require_observability_access(user: User) -> None:
    if user.role not in ADMIN_ROLES:
        raise PermissionError("Admin access required for observability")


def build_observability_report(db: Session, *, hours: int = 24) -> dict:
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    base = db.query(DashboardQueryLog).filter(DashboardQueryLog.created_at >= since)

    total = int(base.count() or 0)
    cache_hits = int(base.filter(DashboardQueryLog.cache_hit == 1).count() or 0)
    cache_hit_rate = round((cache_hits / total) * 100, 2) if total else 0.0

    slowest = (
        db.query(
            DashboardQueryLog.dataset,
            DashboardQueryLog.source_table,
            func.avg(DashboardQueryLog.execution_time_ms).label("avg_ms"),
            func.max(DashboardQueryLog.execution_time_ms).label("max_ms"),
            func.count(DashboardQueryLog.id).label("query_count"),
            func.avg(DashboardQueryLog.row_count).label("avg_rows"),
        )
        .filter(DashboardQueryLog.created_at >= since, DashboardQueryLog.cache_hit == 0)
        .group_by(DashboardQueryLog.dataset, DashboardQueryLog.source_table)
        .order_by(func.avg(DashboardQueryLog.execution_time_ms).desc())
        .limit(20)
        .all()
    )

    datasets = (
        db.query(
            DashboardQueryLog.dataset,
            func.count(DashboardQueryLog.id).label("query_count"),
            func.sum(case((DashboardQueryLog.cache_hit == 1, 1), else_=0)).label("cache_hits"),
        )
        .filter(DashboardQueryLog.created_at >= since)
        .group_by(DashboardQueryLog.dataset)
        .order_by(func.count(DashboardQueryLog.id).desc())
        .all()
    )

    slow_queries = (
        base.filter(
            DashboardQueryLog.cache_hit == 0,
            DashboardQueryLog.execution_time_ms >= SLOW_QUERY_THRESHOLD_MS,
        )
        .order_by(DashboardQueryLog.execution_time_ms.desc())
        .limit(50)
        .all()
    )

    return {
        "window_hours": hours,
        "total_queries": total,
        "cache_hit_rate_percent": cache_hit_rate,
        "slowest_widgets": [
            {
                "dataset": row.dataset,
                "source_table": row.source_table,
                "avg_execution_ms": round(float(row.avg_ms or 0), 2),
                "max_execution_ms": int(row.max_ms or 0),
                "query_count": int(row.query_count or 0),
                "avg_rows": round(float(row.avg_rows or 0), 2),
            }
            for row in slowest
        ],
        "most_used_datasets": [
            {
                "dataset": row.dataset,
                "query_count": int(row.query_count or 0),
                "cache_hits": int(row.cache_hits or 0),
            }
            for row in datasets
        ],
        "slow_queries": [
            {
                "user_id": row.user_id,
                "dataset": row.dataset,
                "source_table": row.source_table,
                "execution_time_ms": row.execution_time_ms,
                "row_count": row.row_count,
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in slow_queries
        ],
        "failed_queries": [],
    }
