"""Human-feedback API for Lumyn Intelligence.

Additive router: exposes the local feedback store and its review workflow.
It does not modify the existing chat pipeline, MCP tools, auth or RBAC.
"""
from __future__ import annotations

import logging
from typing import Any, Literal, Optional

from app.core.rate_limit import enforce_mutation_rate_limit
from app.dependencies.auth import get_current_user
from app.intelligence import feedback as feedback_store
from app.intelligence.writes import require_intelligence_writer, user_can_write
from app.models.user_model import User
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

logger = logging.getLogger("lumyn.intelligence.feedback.api")
router = APIRouter()


class FeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=1000)
    original_answer: str = Field(min_length=1, max_length=8000)
    feedback_status: Literal["correct", "incorrect", "corrected"]
    corrected_answer: Optional[str] = Field(default=None, max_length=8000)
    resolved_intent: Optional[str] = Field(default=None, max_length=80)
    floor_id: Optional[int] = Field(default=None, ge=1)
    floor_name: Optional[str] = Field(default=None, max_length=200)
    area_id: Optional[int] = Field(default=None, ge=1)
    area_name: Optional[str] = Field(default=None, max_length=200)
    query_params: dict[str, Any] = Field(default_factory=dict)
    source_refs: list[Any] = Field(default_factory=list)
    model_id: Optional[str] = Field(default=None, max_length=200)


class VerificationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    verified_answer: Optional[str] = Field(default=None, max_length=8000)
    agrees: bool
    notes: Optional[str] = Field(default=None, max_length=2000)


class ReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["approved", "rejected", "pending"]
    notes: Optional[str] = Field(default=None, max_length=2000)


def _ensure_visible(record: dict[str, Any], current_user: User) -> dict[str, Any]:
    """Non-writers may only see (and act on) their own feedback."""
    if user_can_write(current_user) or record.get("user_id") == current_user.id:
        return record
    raise HTTPException(status_code=403, detail="You do not have access to this feedback record.")


@router.post("/feedback")
def create_feedback(
    payload: FeedbackRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
):
    enforce_mutation_rate_limit(request)
    try:
        record = feedback_store.save_feedback(current_user.id, payload.model_dump())
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    except (OSError, feedback_store.sqlite3.Error, RuntimeError) as error:
        logger.error(
            "Feedback capture failed user_id=%s error_type=%s",
            current_user.id,
            type(error).__name__,
        )
        raise HTTPException(status_code=503, detail="Local feedback storage is unavailable.") from None
    return record


@router.get("/feedback")
def list_feedback(
    review_status: Optional[str] = Query(default=None),
    limit: int = Query(default=feedback_store.DEFAULT_PAGE_SIZE, ge=1, le=feedback_store.MAX_PAGE_SIZE),
    current_user: User = Depends(get_current_user),
):
    if review_status is not None and review_status not in feedback_store.REVIEW_STATUSES:
        raise HTTPException(status_code=422, detail="Invalid review_status filter.")
    owner = None if user_can_write(current_user) else current_user.id
    try:
        records = feedback_store.list_feedback(
            user_id=owner, review_status=review_status, limit=limit
        )
        summary = feedback_store.feedback_summary() if user_can_write(current_user) else None
    except (OSError, feedback_store.sqlite3.Error, RuntimeError) as error:
        logger.error("Feedback listing failed error_type=%s", type(error).__name__)
        raise HTTPException(status_code=503, detail="Local feedback storage is unavailable.") from None
    return {
        "records": records,
        "count": len(records),
        "can_review": user_can_write(current_user),
        "summary": summary,
    }


@router.get("/feedback/summary")
def feedback_summary(current_user: User = Depends(get_current_user)):
    require_intelligence_writer(current_user)
    try:
        return feedback_store.feedback_summary()
    except (OSError, feedback_store.sqlite3.Error, RuntimeError) as error:
        logger.error("Feedback summary failed error_type=%s", type(error).__name__)
        raise HTTPException(status_code=503, detail="Local feedback storage is unavailable.") from None


@router.get("/feedback/{feedback_id}")
def get_feedback(feedback_id: str, current_user: User = Depends(get_current_user)):
    try:
        record = feedback_store.get_feedback(feedback_id)
    except (OSError, feedback_store.sqlite3.Error, RuntimeError) as error:
        logger.error("Feedback read failed error_type=%s", type(error).__name__)
        raise HTTPException(status_code=503, detail="Local feedback storage is unavailable.") from None
    if not record:
        raise HTTPException(status_code=404, detail="Feedback record not found.")
    return _ensure_visible(record, current_user)


@router.post("/feedback/{feedback_id}/verify")
def verify_feedback(
    feedback_id: str,
    payload: VerificationRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """Attach an independently obtained answer; never auto-approves."""
    require_intelligence_writer(current_user)
    enforce_mutation_rate_limit(request)
    try:
        return feedback_store.record_verification(
            feedback_id,
            verified_answer=payload.verified_answer,
            agrees=payload.agrees,
            notes=payload.notes,
            reviewer_id=current_user.id,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="Feedback record not found.") from None
    except (OSError, feedback_store.sqlite3.Error, RuntimeError) as error:
        logger.error("Feedback verification failed error_type=%s", type(error).__name__)
        raise HTTPException(status_code=503, detail="Local feedback storage is unavailable.") from None


@router.post("/feedback/{feedback_id}/review")
def review_feedback(
    feedback_id: str,
    payload: ReviewRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """Human approval gate: approve / reject / reset a feedback record."""
    require_intelligence_writer(current_user)
    enforce_mutation_rate_limit(request)
    try:
        return feedback_store.set_review_status(
            feedback_id,
            status=payload.status,
            reviewer_id=current_user.id,
            notes=payload.notes,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="Feedback record not found.") from None
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    except (OSError, feedback_store.sqlite3.Error, RuntimeError) as error:
        logger.error("Feedback review failed error_type=%s", type(error).__name__)
        raise HTTPException(status_code=503, detail="Local feedback storage is unavailable.") from None
