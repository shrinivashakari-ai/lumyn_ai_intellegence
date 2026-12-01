"""Execution logging and slow-query monitoring (Phase 5.5)."""

from __future__ import annotations

import logging
from dataclasses import dataclass

from sqlalchemy import Column, ForeignKey, Integer, String, TIMESTAMP, func
from sqlalchemy.orm import Session

from app.database.session import Base

logger = logging.getLogger(__name__)

SLOW_QUERY_THRESHOLD_MS = 2000


class DashboardQueryLog(Base):
    __tablename__ = "dashboard_query_log"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    dataset = Column(String(64), nullable=False, index=True)
    execution_time_ms = Column(Integer, nullable=False)
    source_table = Column(String(128), nullable=True)
    row_count = Column(Integer, nullable=False, default=0)
    cache_hit = Column(Integer, nullable=False, default=0)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now(), index=True)


@dataclass(frozen=True)
class QueryExecutionMetrics:
    dataset: str
    source_table: str
    execution_time_ms: int
    row_count: int
    cache_hit: bool


def log_query_execution(
    db: Session,
    *,
    user_id: int | None,
    metrics: QueryExecutionMetrics,
) -> None:
    row = DashboardQueryLog(
        user_id=user_id,
        dataset=metrics.dataset,
        execution_time_ms=metrics.execution_time_ms,
        source_table=metrics.source_table,
        row_count=metrics.row_count,
        cache_hit=1 if metrics.cache_hit else 0,
    )
    db.add(row)
    db.commit()

    if metrics.execution_time_ms >= SLOW_QUERY_THRESHOLD_MS and not metrics.cache_hit:
        logger.warning(
            "Slow custom dashboard query dataset=%s source=%s rows=%s duration_ms=%s user_id=%s",
            metrics.dataset,
            metrics.source_table,
            metrics.row_count,
            metrics.execution_time_ms,
            user_id,
        )
