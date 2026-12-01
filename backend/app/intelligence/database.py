from __future__ import annotations

import logging
import os
from functools import lru_cache
from typing import Generator

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.utils.local_only import normalize_loopback_host
from fastapi import HTTPException

logger = logging.getLogger("lumyn.intelligence.database")


def _bounded_statement_timeout() -> int:
    raw = os.getenv("INTELLIGENCE_DB_STATEMENT_TIMEOUT_MS", "15000")
    try:
        timeout_ms = int(raw)
    except ValueError:
        raise RuntimeError(
            "INTELLIGENCE_DB_STATEMENT_TIMEOUT_MS must be an integer."
        ) from None
    if not 1000 <= timeout_ms <= 60000:
        raise RuntimeError(
            "INTELLIGENCE_DB_STATEMENT_TIMEOUT_MS must be between 1000 and 60000."
        )
    return timeout_ms


@lru_cache(maxsize=2)
def _session_factory(database_url: str, statement_timeout_ms: int) -> sessionmaker:
    parsed_url = make_url(database_url)
    if parsed_url.get_backend_name() != "postgresql":
        raise RuntimeError("INTELLIGENCE_DATABASE_URL must use PostgreSQL.")
    if any(parsed_url.query.get(key) for key in ("host", "hostaddr", "service")):
        raise RuntimeError("INTELLIGENCE_DATABASE_URL cannot override the local host.")
    parsed_url = parsed_url.set(
        host=normalize_loopback_host(parsed_url.host, "INTELLIGENCE_DATABASE_URL")
    )
    if parsed_url.username != "lumyn_intelligence_ro":
        raise RuntimeError(
            "INTELLIGENCE_DATABASE_URL must use the lumyn_intelligence_ro account."
        )

    engine = create_engine(
        parsed_url,
        pool_pre_ping=True,
        pool_size=4,
        max_overflow=0,
        pool_timeout=5,
        connect_args={
            "connect_timeout": 5,
            "options": f"-c statement_timeout={statement_timeout_ms}",
        },
    )
    return sessionmaker(bind=engine, autocommit=False, autoflush=False)


def get_intelligence_db() -> Generator[Session, None, None]:
    db: Session | None = None
    try:
        database_url = os.getenv("INTELLIGENCE_DATABASE_URL", "").strip()
        if not database_url:
            raise RuntimeError(
                "INTELLIGENCE_DATABASE_URL must configure the local read-only account."
            )

        factory = _session_factory(database_url, _bounded_statement_timeout())
        db = factory()
        db.execute(text("SET TRANSACTION READ ONLY"))
        db.execute(
            text("SELECT set_config('statement_timeout', :timeout, true)"),
            {"timeout": f"{_bounded_statement_timeout()}ms"},
        )
    except (RuntimeError, SQLAlchemyError) as error:
        if db is not None:
            try:
                db.close()
            except SQLAlchemyError as close_error:
                logger.error(
                    "Intelligence database cleanup failed error_type=%s",
                    type(close_error).__name__,
                )
        logger.error(
            "Intelligence database setup failed error_type=%s",
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Intelligence read-only database is unavailable.",
        ) from None

    assert db is not None
    try:
        yield db
    finally:
        try:
            db.rollback()
        finally:
            db.close()
