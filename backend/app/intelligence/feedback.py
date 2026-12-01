"""Local human-feedback store for Lumyn Intelligence.

Captures user verdicts (correct / incorrect / corrected) on Lumyn AI answers so
they can be reviewed, independently verified, and eventually promoted into a
reviewed local learning dataset.

Design constraints (see the task spec):
  * Local only -- stored on local disk, never uploaded anywhere.
  * Never treat a user correction as fact: corrections are stored as *pending*
    and only become training candidates after a human approval step.
  * Never store secrets -- database passwords, DSNs, JWTs, cookies and any other
    credential-looking keys/values are stripped before persistence.
  * No personal data beyond the numeric user id.
"""
from __future__ import annotations

import json
import logging
import os
import re
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from app.utils.paths import get_base_dir

logger = logging.getLogger("lumyn.intelligence.feedback")

MAX_QUESTION_LENGTH = 1000
MAX_ANSWER_LENGTH = 8000
MAX_NOTE_LENGTH = 2000

FEEDBACK_STATUSES = ("correct", "incorrect", "corrected")
REVIEW_STATUSES = ("pending", "verified", "rejected", "approved")
DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 200

# Keys that must never be persisted, matched case-insensitively as substrings.
_SECRET_KEY_PATTERN = re.compile(
    r"(pass|secret|token|auth|cookie|dsn|credential|api[_-]?key|private)",
    re.IGNORECASE,
)
# Value patterns redacted anywhere inside free text.
_REDACT_VALUE_PATTERN = re.compile(
    r"(postgres(?:ql)?(?:\+\w+)?://\S+"
    r"|Bearer\s+\S+"
    r"|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)"
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _database_path() -> Path:
    """Local drive only -- mirrors the RAG store's storage policy."""
    configured = os.getenv("INTELLIGENCE_FEEDBACK_DB_PATH", "").strip()
    if configured:
        if os.name == "nt" and configured.startswith(("\\\\", "//")):
            raise RuntimeError("INTELLIGENCE_FEEDBACK_DB_PATH must be on local storage.")
        path = Path(configured).expanduser()
        if not path.is_absolute():
            path = Path(get_base_dir()) / path
    else:
        path = Path(get_base_dir()) / "local_data" / "intelligence_feedback.sqlite3"

    path = path.resolve()
    if os.name == "nt" and str(path).startswith("\\\\"):
        raise RuntimeError("The feedback store cannot use a network path.")
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _connect() -> sqlite3.Connection:
    connection = sqlite3.connect(_database_path(), timeout=5)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout = 5000")
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS intelligence_feedback (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            user_id INTEGER NOT NULL,
            question TEXT NOT NULL,
            original_answer TEXT NOT NULL,
            corrected_answer TEXT,
            feedback_status TEXT NOT NULL,
            resolved_intent TEXT,
            floor_id INTEGER,
            floor_name TEXT,
            area_id INTEGER,
            area_name TEXT,
            query_params_json TEXT NOT NULL DEFAULT '{}',
            source_refs_json TEXT NOT NULL DEFAULT '[]',
            model_id TEXT,
            review_status TEXT NOT NULL DEFAULT 'pending',
            verification_json TEXT,
            reviewed_by INTEGER,
            reviewed_at TEXT,
            review_notes TEXT
        )
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_intelligence_feedback_review
        ON intelligence_feedback (review_status, created_at)
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_intelligence_feedback_user
        ON intelligence_feedback (user_id, created_at)
        """
    )
    return connection


def _sanitize(value: Any) -> Any:
    """Recursively drop credential-looking keys and redact credential values."""
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for key, item in value.items():
            if isinstance(key, str) and _SECRET_KEY_PATTERN.search(key):
                continue
            cleaned[key] = _sanitize(item)
        return cleaned
    if isinstance(value, (list, tuple)):
        return [_sanitize(item) for item in value]
    if isinstance(value, str):
        return _REDACT_VALUE_PATTERN.sub("[redacted]", value)
    return value


def _clamp_text(value: Optional[str], limit: int) -> Optional[str]:
    if value is None:
        return None
    text = str(value)
    return text[:limit]


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    record = dict(row)
    for field, fallback in (("query_params_json", {}), ("source_refs_json", []), ("verification_json", None)):
        raw = record.pop(field, None)
        key = {
            "query_params_json": "query_params",
            "source_refs_json": "source_refs",
            "verification_json": "verification",
        }[field]
        try:
            record[key] = json.loads(raw) if raw not in (None, "") else fallback
        except (TypeError, ValueError):
            record[key] = fallback
    return record


def save_feedback(user_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    """Persist one user feedback record. Corrections start as ``pending`` review."""
    status = str(payload.get("feedback_status", "")).strip().lower()
    if status not in FEEDBACK_STATUSES:
        raise ValueError("feedback_status must be one of correct, incorrect, corrected.")

    corrected = _clamp_text(payload.get("corrected_answer"), MAX_ANSWER_LENGTH)
    if status == "corrected" and not (corrected or "").strip():
        raise ValueError("A corrected answer must be provided for 'corrected' feedback.")

    feedback_id = uuid.uuid4().hex
    now = _now()
    query_params = json.dumps(_sanitize(payload.get("query_params") or {}))
    source_refs = json.dumps(_sanitize(payload.get("source_refs") or []))
    # Corrections are never trusted on their own: always start pending.
    review_status = "pending"

    with _connect() as connection:
        connection.execute(
            """
            INSERT INTO intelligence_feedback (
                id, created_at, updated_at, user_id, question, original_answer,
                corrected_answer, feedback_status, resolved_intent, floor_id,
                floor_name, area_id, area_name, query_params_json, source_refs_json,
                model_id, review_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                feedback_id,
                now,
                now,
                user_id,
                _clamp_text(payload.get("question"), MAX_QUESTION_LENGTH),
                _clamp_text(payload.get("original_answer"), MAX_ANSWER_LENGTH),
                corrected,
                status,
                _clamp_text(payload.get("resolved_intent"), 80),
                payload.get("floor_id"),
                _clamp_text(payload.get("floor_name"), 200),
                payload.get("area_id"),
                _clamp_text(payload.get("area_name"), 200),
                query_params,
                source_refs,
                _clamp_text(payload.get("model_id"), 200),
                review_status,
            ),
        )
        row = connection.execute(
            "SELECT * FROM intelligence_feedback WHERE id = ?", (feedback_id,)
        ).fetchone()
    logger.info("Feedback captured id=%s status=%s user_id=%s", feedback_id, status, user_id)
    return _row_to_dict(row)


def list_feedback(
    *,
    user_id: Optional[int] = None,
    review_status: Optional[str] = None,
    limit: int = DEFAULT_PAGE_SIZE,
) -> list[dict[str, Any]]:
    limit = max(1, min(int(limit), MAX_PAGE_SIZE))
    clauses: list[str] = []
    params: list[Any] = []
    if user_id is not None:
        clauses.append("user_id = ?")
        params.append(user_id)
    if review_status in REVIEW_STATUSES:
        clauses.append("review_status = ?")
        params.append(review_status)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.append(limit)
    with _connect() as connection:
        rows = connection.execute(
            f"SELECT * FROM intelligence_feedback {where} ORDER BY created_at DESC LIMIT ?",
            params,
        ).fetchall()
    return [_row_to_dict(row) for row in rows]


def get_feedback(feedback_id: str) -> Optional[dict[str, Any]]:
    with _connect() as connection:
        row = connection.execute(
            "SELECT * FROM intelligence_feedback WHERE id = ?", (feedback_id,)
        ).fetchone()
    return _row_to_dict(row) if row else None


def feedback_summary() -> dict[str, Any]:
    with _connect() as connection:
        by_status = dict(
            connection.execute(
                "SELECT feedback_status, COUNT(*) FROM intelligence_feedback GROUP BY feedback_status"
            ).fetchall()
        )
        by_review = dict(
            connection.execute(
                "SELECT review_status, COUNT(*) FROM intelligence_feedback GROUP BY review_status"
            ).fetchall()
        )
        total = connection.execute("SELECT COUNT(*) FROM intelligence_feedback").fetchone()[0]
    return {
        "total": total,
        "by_feedback_status": {key: by_status.get(key, 0) for key in FEEDBACK_STATUSES},
        "by_review_status": {key: by_review.get(key, 0) for key in REVIEW_STATUSES},
    }


def record_verification(
    feedback_id: str,
    *,
    verified_answer: Optional[str],
    agrees: bool,
    notes: Optional[str],
    reviewer_id: int,
) -> dict[str, Any]:
    """Attach an independently obtained answer and mark the outcome."""
    verification = {
        "verified_answer": _clamp_text(verified_answer, MAX_ANSWER_LENGTH),
        "agrees_with_correction": bool(agrees),
        "verified_at": _now(),
        "verified_by": reviewer_id,
        "notes": _clamp_text(notes, MAX_NOTE_LENGTH),
    }
    status = "verified" if agrees else "rejected"
    return _update(
        feedback_id,
        review_status=status,
        verification_json=json.dumps(verification),
        reviewed_by=reviewer_id,
        reviewed_at=_now(),
        review_notes=_clamp_text(notes, MAX_NOTE_LENGTH),
    )


def set_review_status(
    feedback_id: str,
    *,
    status: str,
    reviewer_id: int,
    notes: Optional[str] = None,
) -> dict[str, Any]:
    if status not in REVIEW_STATUSES:
        raise ValueError("Invalid review status.")
    return _update(
        feedback_id,
        review_status=status,
        reviewed_by=reviewer_id,
        reviewed_at=_now(),
        review_notes=_clamp_text(notes, MAX_NOTE_LENGTH),
    )


def _update(feedback_id: str, **fields: Any) -> dict[str, Any]:
    if not fields:
        raise ValueError("Nothing to update.")
    fields["updated_at"] = _now()
    assignments = ", ".join(f"{name} = ?" for name in fields)
    params = list(fields.values()) + [feedback_id]
    with _connect() as connection:
        cursor = connection.execute(
            f"UPDATE intelligence_feedback SET {assignments} WHERE id = ?", params
        )
        if cursor.rowcount == 0:
            raise KeyError(feedback_id)
        row = connection.execute(
            "SELECT * FROM intelligence_feedback WHERE id = ?", (feedback_id,)
        ).fetchone()
    return _row_to_dict(row)
