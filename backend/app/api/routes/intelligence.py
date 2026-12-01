from __future__ import annotations

import asyncio
import logging
import os
import re
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from app.core.rate_limit import enforce_mutation_rate_limit
from app.database.session import get_db
from app.dependencies.auth import get_current_user
from app.intelligence.database import get_intelligence_db
from app.intelligence.alerts import build_alert_report, format_alert_answer
from app.intelligence.maintenance_queries import (
    answer_maintenance_question,
    maintenance_question_kind,
)
from app.intelligence.runtime_config import (
    load_intelligence_runtime_config,
    operational_reports_enabled,
)
from app.intelligence.utilization import (
    build_utilization_report,
    format_utilization_answer,
)
from app.intelligence.model_response import public_model_metadata
from app.intelligence.provider import check_provider, explain_evidence
from app.intelligence.rag import (MAX_DOCUMENT_BYTES, delete_document,
                                  index_document, list_documents,
                                  search_documents)
from app.intelligence.scope import resolve_chat_floor_id
from app.intelligence.reports import build_structured_report
from app.intelligence.occupancy_hierarchy import format_live_occupancy_answer
from app.intelligence.analytics import (build_occupancy_history_report,
                                          format_occupancy_history_answer)
from app.intelligence.chat_responses import (energy_dashboard_chat_answer,
                                               format_combined_analytics_answer)
from app.intelligence.conversation import (
    conversation_response,
    mixed_greeting_response,
    strip_mixed_greeting,
)
from app.intelligence.query_plan import plan_question
from app.intelligence.serial_lookup import (
    format_serial_answers,
    format_serial_location_answers,
    lookup_serial_for_request,
    parse_serial_question,
)
from app.intelligence.live_serial_lookup import (
    format_live_status_answer,
    is_live_status_question,
    lookup_live_inventory_for_request,
)
from app.intelligence.time_range import json_safe_period
from app.intelligence.after_hours_history import (
    build_historical_after_hours_meeting_rooms_report,
)
from app.intelligence.service import (answer_from_evidence, build_overview,
                                      build_after_hours_meeting_rooms_report,
                                      build_dashboard_energy_report,
                                      build_live_occupancy_report,
                                      classify_question, refresh_live_occupancy,
                                      visible_floors)
from app.intelligence.writes import (require_intelligence_writer,
                                     resolve_unresolved_driver, user_can_write)
from app.models.user_model import User
from app.models.intelligence_interaction_log import IntelligenceInteractionLog
from app.schemas.intelligence import IntelligenceChatResponse
from fastapi import (APIRouter, Depends, File, HTTPException, Query, Request,
                     UploadFile)
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

logger = logging.getLogger("lumyn.intelligence.api")
router = APIRouter()


def _record_intelligence_interaction(
    db: Session,
    user: User,
    question: str,
    response: dict,
) -> None:
    serial_question = parse_serial_question(question)
    if serial_question is not None:
        serials = serial_question.serials or (
            (serial_question.serial,) if serial_question.serial else ()
        )
        for serial in serials:
            question = re.sub(re.escape(serial), "[serial]", question, flags=re.IGNORECASE)

    scope = response.get("scope")
    scoped_floors = scope.get("floors", []) if isinstance(scope, dict) else []
    floor_ids = sorted({
        floor_id
        for floor in scoped_floors
        if isinstance(floor, dict)
        for floor_id in [floor.get("id", floor.get("floor_id"))]
        if isinstance(floor_id, int)
    })
    query_history = jsonable_encoder(
        {
            "evidence": response.get("evidence") or [],
            "report": response.get("report"),
            "reports": response.get("reports"),
            "sources": response.get("sources") or [],
        }
    )
    retention_raw = os.getenv("INTELLIGENCE_DIAGNOSTICS_RETENTION_DAYS", "90")
    try:
        retention_days = int(retention_raw)
    except ValueError:
        raise HTTPException(
            status_code=500,
            detail="Intelligence diagnostics retention is misconfigured.",
        ) from None
    if retention_days < 1 or retention_days > 3650:
        raise HTTPException(
            status_code=500,
            detail="Intelligence diagnostics retention must be between 1 and 3650 days.",
        )

    captured_at = response.get("captured_at")
    if isinstance(captured_at, str):
        try:
            captured_at = datetime.fromisoformat(captured_at)
        except ValueError:
            captured_at = None
    db.add(
        IntelligenceInteractionLog(
            user_id=user.id,
            question=question,
            answer=str(response.get("answer") or ""),
            intent=str(response.get("intent") or "unknown")[:80],
            floor_ids=floor_ids,
            query_history=query_history,
            captured_at=captured_at if isinstance(captured_at, datetime) else None,
        )
    )
    db.query(IntelligenceInteractionLog).filter(
        IntelligenceInteractionLog.created_at
        < datetime.now(timezone.utc) - timedelta(days=retention_days)
    ).delete(synchronize_session=False)
    try:
        db.commit()
    except SQLAlchemyError as error:
        db.rollback()
        logger.error(
            "Intelligence diagnostics write failed user_id=%s error_type=%s",
            user.id,
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Intelligence diagnostics storage is unavailable.",
        ) from None


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=1000)
    floor_id: Optional[int] = Field(default=None, ge=1)


class ResolveDriverRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    driver_id: int = Field(ge=1)
    confirmed_resolved: Literal[True]


@router.get("/overview")
def get_intelligence_overview(
    floor_id: Optional[int] = Query(default=None, ge=1),
    db: Session = Depends(get_intelligence_db),
    current_user: User = Depends(get_current_user),
):
    overview = build_overview(db, current_user, floor_id)
    overview["permissions"] = {"write": user_can_write(current_user)}
    logger.info(
        "Intelligence overview user_id=%s floor_ids=%s",
        current_user.id,
        [floor["id"] for floor in overview["scope"]["floors"]],
    )
    return overview


@router.get("/provider")
async def get_intelligence_provider_status(
    current_user: User = Depends(get_current_user),
):
    status = await check_provider()
    logger.info(
        "Intelligence provider status requested user_id=%s status=%s",
        current_user.id,
        status["status"],
    )
    return status


@router.post("/rag/documents")
async def upload_intelligence_document(
    request: Request,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    require_intelligence_writer(current_user)
    enforce_mutation_rate_limit(request)
    try:
        content = await file.read(MAX_DOCUMENT_BYTES + 1)
    except OSError as error:
        logger.error(
            "Local document upload read failed user_id=%s error_type=%s",
            current_user.id,
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="The uploaded document could not be read locally.",
        ) from None
    finally:
        await file.close()
    try:
        document = index_document(current_user.id, file.filename or "", content)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    except (OSError, sqlite3.Error, RuntimeError) as error:
        logger.error(
            "Local document indexing failed user_id=%s error_type=%s",
            current_user.id,
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Local document indexing is unavailable.",
        ) from None
    logger.info(
        "Local document indexed user_id=%s document_id=%s size_bytes=%s",
        current_user.id,
        document["id"],
        document["size_bytes"],
    )
    return document


@router.get("/rag/documents")
def list_intelligence_documents(current_user: User = Depends(get_current_user)):
    try:
        documents = list_documents(current_user.id)
    except (OSError, sqlite3.Error, RuntimeError) as error:
        logger.error(
            "Local document listing failed user_id=%s error_type=%s",
            current_user.id,
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Local document storage is unavailable.",
        ) from None
    return {"documents": documents, "count": len(documents)}


@router.get("/rag/search")
def search_intelligence_documents(
    query: str = Query(min_length=1, max_length=1000),
    limit: int = Query(default=3, ge=1, le=5),
    current_user: User = Depends(get_current_user),
):
    try:
        documents = search_documents(current_user.id, query.strip(), limit)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    except (OSError, sqlite3.Error, RuntimeError) as error:
        logger.error(
            "Local document search failed user_id=%s error_type=%s",
            current_user.id,
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Local document search is unavailable.",
        ) from None
    return {"documents": documents, "count": len(documents)}


@router.delete("/rag/documents/{document_id}")
def delete_intelligence_document(
    document_id: str,
    current_user: User = Depends(get_current_user),
):
    require_intelligence_writer(current_user)
    if not document_id.isalnum() or len(document_id) != 32:
        raise HTTPException(status_code=404, detail="Document not found.")
    try:
        deleted = delete_document(current_user.id, document_id)
    except (OSError, sqlite3.Error, RuntimeError) as error:
        logger.error(
            "Local document deletion failed user_id=%s error_type=%s",
            current_user.id,
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Local document storage is unavailable.",
        ) from None
    if not deleted:
        raise HTTPException(status_code=404, detail="Document not found.")
    logger.info(
        "Local document deleted user_id=%s document_id=%s",
        current_user.id,
        document_id,
    )
    return {"deleted": True}


@router.post("/actions/resolve-driver")
def resolve_driver_error(
    payload: ResolveDriverRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    enforce_mutation_rate_limit(request)
    return resolve_unresolved_driver(
        db,
        current_user,
        payload.driver_id,
        confirmed_resolved=payload.confirmed_resolved,
    )


@router.post("/chat", response_model=IntelligenceChatResponse)
async def intelligence_chat(
    payload: ChatRequest,
    request: Request,
    db: Session = Depends(get_intelligence_db),
    settings_db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    enforce_mutation_rate_limit(request)
    question = payload.question.strip()
    if not question:
        raise HTTPException(status_code=422, detail="Question must not be blank.")

    social = conversation_response(question)
    if social is not None:
        response = {
            "answer": social[1],
            "intent": social[0],
            "content_type": "plain_text",
            "scope": {},
            "captured_at": datetime.now(timezone.utc),
            "evidence": [],
            "sources": [],
            "report": None,
            "reports": None,
            "model": None,
            "schema_version": 1,
        }
        _record_intelligence_interaction(settings_db, current_user, payload.question, response)
        return response
    mixed_greeting, remaining_question = strip_mixed_greeting(question)
    if mixed_greeting is not None:
        question = remaining_question

    serial_question = parse_serial_question(question)
    if serial_question is not None:
        if serial_question.serial is None:
            raise HTTPException(
                status_code=422,
                detail=(
                    "Provide a serial number using letters, numbers, dots, "
                    "underscores, slashes, or hyphens."
                ),
            )
        try:
            resolved_floor_id = resolve_chat_floor_id(
                db,
                current_user,
                question,
                payload.floor_id,
            )
            available_floors = visible_floors(db, current_user)
            scoped_floors = (
                [floor for floor in available_floors if floor["id"] == resolved_floor_id]
                if resolved_floor_id is not None
                else available_floors
            )
            results = []
            for serial_value in serial_question.serials or (serial_question.serial,):
                results.append(
                    (
                        serial_value,
                        await lookup_serial_for_request(
                            db,
                            serial_value,
                            [floor["id"] for floor in scoped_floors],
                            request,
                        ),
                    )
                )
        except SQLAlchemyError as error:
            logger.error(
                "Intelligence serial lookup failed user_id=%s error_type=%s",
                current_user.id,
                type(error).__name__,
            )
            raise HTTPException(
                status_code=503,
                detail="Serial lookup is currently unavailable.",
            ) from None

        serial_location_only = bool(
            re.search(r"\b(?:where|location|located)\b", question, re.IGNORECASE)
        ) and not bool(
            re.search(
                r"\b(?:which|what)\s+device\b|\b(?:status|availability|online|offline|details?|information|everything)\b",
                question,
                re.IGNORECASE,
            )
        )
        serial_answer = (
            format_serial_location_answers(results)
            if serial_location_only
            else format_serial_answers(results, question)
        )
        if mixed_greeting:
            serial_answer = mixed_greeting_response(mixed_greeting, serial_answer)
        serial_evidence = []
        for _serial, result in results:
            for match in result.matches:
                floors = [
                    floor_name
                    for floor_name in match.get("floor_names", [])
                    if floor_name
                ]
                if serial_location_only:
                    for floor_name in floors:
                        if match.get("area_name"):
                            location_evidence = {
                                "floor": floor_name,
                                "area": match["area_name"],
                            }
                            if result.fallback_used:
                                location_evidence["source"] = (
                                    "last_recorded_authorized_device_data"
                                )
                            serial_evidence.append(location_evidence)
                else:
                    serial_evidence.append(
                        {
                            "serial": match.get("serial"),
                            "controller": match.get("controller"),
                            "device": match.get("name"),
                            "type": match.get("type"),
                            "model": match.get("model"),
                            "status": match.get("status"),
                            "last_observation": match.get("last_observation"),
                            "floors": floors,
                            "area": match.get("area_name"),
                        }
                    )
        response = {
            "answer": serial_answer,
            "intent": "device_serial_lookup",
            "scope": {
                "floors": scoped_floors,
                "available_floors": available_floors,
            },
            "captured_at": datetime.now(timezone.utc),
            "evidence": serial_evidence,
            "report": None,
            "reports": None,
            "model": None,
            "schema_version": 1,
        }
        _record_intelligence_interaction(settings_db, current_user, payload.question, response)
        return response

    if is_live_status_question(question):
        try:
            resolved_floor_id = resolve_chat_floor_id(
                db,
                current_user,
                question,
                payload.floor_id,
            )
            available_floors = visible_floors(db, current_user)
            scoped_floors = (
                [floor for floor in available_floors if floor["id"] == resolved_floor_id]
                if resolved_floor_id is not None
                else available_floors
            )
            live_result = await lookup_live_inventory_for_request(
                db,
                [floor["id"] for floor in scoped_floors],
                request,
            )
        except SQLAlchemyError as error:
            logger.error(
                "Intelligence live status lookup failed user_id=%s error_type=%s",
                current_user.id,
                type(error).__name__,
            )
            raise HTTPException(
                status_code=503,
                detail="Live device status is currently unavailable.",
            ) from None

        live_answer = format_live_status_answer(live_result, question)
        if mixed_greeting:
            live_answer = mixed_greeting_response(mixed_greeting, live_answer)
        response = {
            "answer": live_answer,
            "intent": "live_device_status",
            "scope": {
                "floors": scoped_floors,
                "available_floors": available_floors,
            },
            "captured_at": live_result.captured_at,
            "evidence": [
                {**device, "captured_at": live_result.captured_at}
                for device in live_result.devices[:50]
            ],
            "report": None,
            "reports": None,
            "model": None,
            "schema_version": 1,
        }
        _record_intelligence_interaction(settings_db, current_user, payload.question, response)
        return response

    maintenance_request = maintenance_question_kind(question)
    if maintenance_request is not None:
        try:
            resolved_floor_id = resolve_chat_floor_id(
                db,
                current_user,
                question,
                payload.floor_id,
            )
            available_floors = visible_floors(db, current_user)
            scoped_floors = (
                [floor for floor in available_floors if floor["id"] == resolved_floor_id]
                if resolved_floor_id is not None
                else available_floors
            )
            maintenance_result = answer_maintenance_question(
                db,
                current_user,
                question,
                scoped_floors,
                resolved_floor_id,
                schedule_db=settings_db,
            )
        except SQLAlchemyError as error:
            logger.error(
                "Intelligence maintenance lookup failed user_id=%s error_type=%s",
                current_user.id,
                type(error).__name__,
            )
            raise HTTPException(
                status_code=503,
                detail="Maintenance lookup is currently unavailable.",
            ) from None
        if maintenance_result is not None:
            maintenance_result.pop("records", None)
            if mixed_greeting:
                maintenance_result["answer"] = mixed_greeting_response(
                    mixed_greeting, maintenance_result["answer"]
                )
            response = {
                **maintenance_result,
                "reports": None,
                "model": None,
                "schema_version": 1,
            }
            _record_intelligence_interaction(settings_db, current_user, payload.question, response)
            return response

    query_plan = plan_question(question)
    planned_period = getattr(query_plan, "reporting_period", None) or {}
    if planned_period.get("needs_clarification"):
        response = {
            "answer": planned_period.get(
                "reason",
                "Please clarify the requested reporting dates.",
            ),
            "intent": (
                "area_utilisation"
                if "area_utilisation" in query_plan.domains
                else "occupancy"
            ),
            "content_type": "plain_text",
            "scope": {},
            "captured_at": datetime.now(timezone.utc),
            "evidence": [],
            "sources": [],
            "report": None,
            "reports": None,
            "model": None,
            "schema_version": 1,
        }
        _record_intelligence_interaction(
            settings_db,
            current_user,
            payload.question,
            response,
        )
        return response
    if (
        "area_utilisation" in query_plan.domains
        and not operational_reports_enabled()
        and (
            getattr(query_plan, "asks_forecast", False)
            or planned_period.get("time_range") == "this_day"
        )
    ):
        response = {
            "answer": (
                "Utilization reporting is disabled by the server configuration. "
                "No occupancy percentage or forecast was substituted."
            ),
            "intent": "area_utilisation",
            "content_type": "plain_text",
            "scope": {},
            "captured_at": datetime.now(timezone.utc),
            "evidence": [],
            "sources": [],
            "report": None,
            "reports": None,
            "model": None,
            "schema_version": 1,
        }
        _record_intelligence_interaction(
            settings_db,
            current_user,
            payload.question,
            response,
        )
        return response
    if (
        operational_reports_enabled()
        and ("area_utilisation" in query_plan.domains or query_plan.alert_question)
    ):
        try:
            area_report = "area_utilisation" in query_plan.domains
            available_floors = visible_floors(
                db,
                current_user,
                include_area_tree=area_report,
            )
            resolved_floor_id = resolve_chat_floor_id(
                db,
                current_user,
                question,
                payload.floor_id,
                authorized_floors=available_floors,
            )
            scoped_floors = (
                [
                    floor
                    for floor in available_floors
                    if floor["id"] == resolved_floor_id
                ]
                if resolved_floor_id is not None
                else available_floors
            )
            config = load_intelligence_runtime_config(settings_db)
            if area_report:
                report = build_utilization_report(
                    db,
                    scoped_floors,
                    question,
                    config,
                )
                answer = format_utilization_answer(report, question)
                evidence = [
                    {
                        "domain": "utilization",
                        "sources": report.get("sources", []),
                        "authorized_floors": [
                            {"id": floor["id"], "name": floor["name"]}
                            for floor in scoped_floors
                        ],
                        "resolved_areas": [
                            {
                                "area_id": record.get("area_id"),
                                "path": record.get("area_path"),
                            }
                            for group in report.get("groups", [])
                            for record in group.get("records", [])[:25]
                        ],
                        "reporting_period": report.get("filters", {}).get(
                            "reporting_period"
                        ),
                        "calculation_basis": report.get("filters", {}).get(
                            "metric_bases"
                        ),
                        "summary": report.get("summary"),
                        "floor_summaries": [
                            {
                                "floor_id": group.get("floor_id"),
                                "floor_name": group.get("floor_name"),
                                "summary": group.get("summary"),
                            }
                            for group in report.get("groups", [])
                        ],
                        "coverage_and_caveats": report.get("data_quality"),
                        "observed": report.get("filters", {})
                        .get("reporting_period", {})
                        .get("kind")
                        != "predicted",
                    }
                ]
                intent = "area_utilisation"
            else:
                report = build_alert_report(
                    db,
                    scoped_floors,
                    config,
                    query_plan.alert_question or "most_recent",
                    alert_type=query_plan.alert_type,
                    limit=getattr(query_plan, "alert_limit", 1),
                )
                answer = format_alert_answer(report)
                evidence = [
                    {
                        "domain": "alerts",
                        "source": report.get("sources", []),
                        "authorized_floors": [
                            {"id": floor["id"], "name": floor["name"]}
                            for floor in scoped_floors
                        ],
                        "reporting_period": None,
                        "summary": report.get("summary"),
                        "records": report.get("records", [])[:25],
                        "coverage_and_caveats": {
                            "long_pending_hours": config.long_pending_hours,
                            "event_timestamp": "reported_time",
                            "resolved_timestamp": "solved_time",
                            "acknowledgement_is_not_resolution": True,
                            "alerts_without_an_authorized_floor_mapping_are_excluded": True,
                        },
                        "observed": True,
                    }
                ]
                intent = "alarm_history"
                report["module"] = "alerts"
                report["title"] = (
                    "Long-pending alerts"
                    if query_plan.alert_question == "long_pending"
                    else "Longest-pending alert"
                    if query_plan.alert_question == "longest_pending"
                    else "Most recent alerts"
                    if query_plan.alert_question == "most_recent"
                    and getattr(query_plan, "alert_limit", 1) > 1
                    else "Most recent alert"
                    if query_plan.alert_question == "most_recent"
                    else "Most recent active alerts"
                    if query_plan.alert_question == "latest_active"
                    and getattr(query_plan, "alert_limit", 1) > 1
                    else "Recommended alert triage"
                    if query_plan.alert_question == "recommendations"
                    else "Latest active alert"
                )
            if area_report:
                report["module"] = "area_utilisation"
                report["title"] = "Space utilization"
            try:
                explanation_raw = await asyncio.wait_for(
                    explain_evidence(question, answer, evidence),
                    timeout=2.0,
                )
            except asyncio.TimeoutError:
                logger.info(
                    "Intelligence explanation timed out; returning deterministic report "
                    "user_id=%s",
                    current_user.id,
                )
                explanation_raw = {"status": "unavailable", "explanation": None}
        except HTTPException:
            raise
        except SQLAlchemyError as error:
            logger.error(
                "Intelligence structured report failed user_id=%s error_type=%s",
                current_user.id,
                type(error).__name__,
            )
            raise HTTPException(
                status_code=503,
                detail="Intelligence reporting data is currently unavailable.",
            ) from None
        except ValueError as error:
            logger.warning(
                "Intelligence structured report rejected user_id=%s reason=%s",
                current_user.id,
                str(error),
            )
            raise HTTPException(status_code=422, detail=str(error)) from None
        scope_floors = [
            {"id": floor["id"], "name": floor["name"]}
            for floor in scoped_floors
        ]
        if mixed_greeting:
            answer = mixed_greeting_response(mixed_greeting, answer)
        response = {
            "answer": answer,
            "intent": intent,
            "content_type": "structured_report",
            "scope": {"floors": scope_floors, "available_floors": scope_floors},
            "captured_at": report.get("captured_at"),
            "evidence": evidence,
            "sources": report.get("sources", []),
            "report": report,
            "reports": None,
            "model": public_model_metadata(explanation_raw),
            "schema_version": 1,
        }
        _record_intelligence_interaction(settings_db, current_user, payload.question, response)
        return response

    resolved_floor_id = resolve_chat_floor_id(
        db,
        current_user,
        question,
        payload.floor_id,
    )
    compare_occupancy_floors = (
        any(
            domain in query_plan.domains
            for domain in ("current_occupancy", "historical_occupancy")
        )
        and bool(re.search(r"\b(?:compare|comparison|versus|vs)\b", question, re.IGNORECASE))
        and "floor" in question.casefold()
    )
    processor_inventory_query = "processor_inventory" in query_plan.domains
    historical_after_hours_meeting_rooms_query = (
        "historical_after_hours_meeting_rooms" in query_plan.domains
    )
    after_hours_meeting_rooms_query = (
        "after_hours_meeting_rooms" in query_plan.domains
        or historical_after_hours_meeting_rooms_query
    )
    processor_inventory_all_floors = (
        processor_inventory_query
        and re.search(
            r"\ball\s+floors?\b|\bby\s+floors?\b|\bfloor[-\s]?wise\b",
            question,
            re.IGNORECASE,
        )
        is not None
    )
    try:
        overview_floor_id = (
            None
            if (
                compare_occupancy_floors
                or processor_inventory_all_floors
                or after_hours_meeting_rooms_query
            )
            else resolved_floor_id
        )
        if after_hours_meeting_rooms_query:
            overview = build_overview(
                db,
                current_user,
                overview_floor_id,
                after_hours_meeting_rooms_only=True,
                historical_after_hours_only=(
                    historical_after_hours_meeting_rooms_query
                ),
            )
            runtime_config = load_intelligence_runtime_config(settings_db)
            if historical_after_hours_meeting_rooms_query:
                overview["after_hours_meeting_rooms"] = (
                    build_historical_after_hours_meeting_rooms_report(
                        db,
                        overview,
                        runtime_config.employee_working_hours,
                        runtime_config.timezone_name,
                        payload.question,
                        parsed_period=query_plan.reporting_period,
                        now=datetime.now(timezone.utc),
                        employee_working_hours_by_floor=(
                            runtime_config.employee_working_hours_by_floor
                        ),
                    )
                )
            else:
                overview["after_hours_meeting_rooms"] = (
                    build_after_hours_meeting_rooms_report(
                        db,
                        overview,
                        runtime_config.employee_working_hours,
                        runtime_config.timezone_name,
                        employee_working_hours_by_floor=(
                            runtime_config.employee_working_hours_by_floor
                        ),
                    )
                )
        elif processor_inventory_query:
            overview = build_overview(
                db,
                current_user,
                overview_floor_id,
                processor_inventory_only=True,
            )
        else:
            overview = build_overview(db, current_user, overview_floor_id)
    except SQLAlchemyError as error:
        logger.error(
            "Intelligence overview failed user_id=%s intent=%s error_type=%s",
            current_user.id,
            classify_question(question),
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Intelligence report data is currently unavailable.",
        ) from None
    except ValueError as error:
        logger.warning(
            "Intelligence report configuration rejected user_id=%s reason=%s",
            current_user.id,
            str(error),
        )
        raise HTTPException(
            status_code=422,
            detail="Intelligence report configuration is invalid.",
        ) from None
    if "current_occupancy" in query_plan.domains:
        refresh_live_occupancy(db, overview)
    intent, answer, evidence = answer_from_evidence(question, overview)
    if "current_occupancy" in query_plan.domains:
        hierarchy_report = build_live_occupancy_report(db, overview, question)
        overview.setdefault("occupancy", {})["hierarchy_report"] = hierarchy_report
        answer = format_live_occupancy_answer(hierarchy_report, question)
        intent = "occupancy"
        evidence = [
            {
                "domain": "occupancy",
                "source": hierarchy_report.get("source"),
                "captured_at": hierarchy_report.get("captured_at"),
                "selection": hierarchy_report.get("selection", {}),
                "summary": hierarchy_report.get("summary", {}),
                "data_quality": hierarchy_report.get("data_quality", {}),
                "records": hierarchy_report.get("records", [])[:50],
            }
        ]
        if compare_occupancy_floors:
            selected_ids = set(
                (hierarchy_report.get("filters") or {}).get("floor_ids") or []
            )
            overview["scope"]["floors"] = [
                floor
                for floor in overview["scope"]["floors"]
                if floor.get("id") in selected_ids
            ]
            overview["scope"]["floor_count"] = len(overview["scope"]["floors"])
    run_occupancy_history = "historical_occupancy" in query_plan.domains
    run_energy_dashboard = (
        intent == "energy" or "historical_energy" in query_plan.domains
    )
    combined_analytics = run_occupancy_history and run_energy_dashboard

    occupancy_answer: str | None = None
    occupancy_evidence: list[dict] = []
    if run_occupancy_history:
        intent = "occupancy"
        if compare_occupancy_floors:
            hierarchy_report = build_live_occupancy_report(db, overview, question)
            selected_ids = set(
                (hierarchy_report.get("filters") or {}).get("floor_ids") or []
            )
            overview["scope"]["floors"] = [
                floor
                for floor in overview["scope"]["floors"]
                if floor.get("id") in selected_ids
            ]
            overview["scope"]["floor_count"] = len(overview["scope"]["floors"])
        config = load_intelligence_runtime_config(settings_db)
        occupancy_report = build_occupancy_history_report(
            db,
            current_user,
            overview,
            question,
            None if compare_occupancy_floors else resolved_floor_id,
            timezone_name=config.timezone_name,
        )
        overview.setdefault("occupancy", {})["history_report"] = occupancy_report
        occupancy_answer = format_occupancy_history_answer(occupancy_report)
        reporting_period = json_safe_period(
            occupancy_report.get("filters", {}).get("reporting_period", {})
        )
        occupancy_evidence = [
            {
                "domain": "occupancy",
                "source": occupancy_report.get("source"),
                "reporting_period": reporting_period,
                "summary": occupancy_report.get("summary", {}),
                "top_areas": occupancy_report.get("records", [])[:10],
            }
        ]
        if not combined_analytics:
            answer = occupancy_answer
            evidence = occupancy_evidence

    energy_answer: str | None = None
    energy_evidence: list[dict] = []
    if run_energy_dashboard:
        dashboard_report = build_dashboard_energy_report(
            db,
            current_user,
            overview,
            question,
            resolved_floor_id,
        )
        overview["energy"]["dashboard_report"] = dashboard_report
        energy_answer, energy_evidence = energy_dashboard_chat_answer(
            question,
            dashboard_report,
        )
        for item in energy_evidence:
            item["domain"] = "energy"
        if not combined_analytics:
            answer = energy_answer
            evidence = energy_evidence

    if combined_analytics:
        intent = "combined_analytics"
        period_label = (
            query_plan.reporting_period or {}
        ).get("label")
        answer = format_combined_analytics_answer(
            occupancy_answer,
            energy_answer,
            period_label,
        )
        evidence = occupancy_evidence + energy_evidence
    if intent == "unsupported" and not evidence:
        try:
            documents = search_documents(current_user.id, question, limit=3)
        except (OSError, sqlite3.Error, RuntimeError) as error:
            logger.error(
                "Local document retrieval failed user_id=%s error_type=%s",
                current_user.id,
                type(error).__name__,
            )
            raise HTTPException(
                status_code=503,
                detail="Local document retrieval is unavailable.",
            ) from None
        if documents:
            intent = "local_documents"
            answer = (
                f"Found {len(documents)} relevant passage(s) in your locally indexed documents. "
                "Review the quoted excerpts and source titles; they are not database records."
            )
            evidence = [
                {
                    "source": "local_document",
                    "document_id": document["id"],
                    "title": document["title"],
                    "excerpt": document["excerpt"],
                    "indexed_at": document["created_at"],
                }
                for document in documents
            ]
    floor_ids = [floor["id"] for floor in overview["scope"]["floors"]]
    logger.info(
        "Intelligence query user_id=%s floor_ids=%s intent=%s question_length=%s",
        current_user.id,
        floor_ids,
        intent,
        len(question),
    )

    explanation_raw = (
        await explain_evidence(question, answer, evidence)
        if evidence and intent not in ("occupancy", "combined_analytics")
        else None
    )
    structured_reports: list = []
    if combined_analytics:
        for report_intent in ("occupancy", "energy"):
            built = build_structured_report(
                report_intent,
                question,
                overview,
                resolved_floor_id,
            )
            if built is not None:
                structured_reports.append(built)
    primary_report = (
        structured_reports[0]
        if combined_analytics and structured_reports
        else build_structured_report(
            "energy" if intent == "combined_analytics" else intent,
            question,
            overview,
            resolved_floor_id,
        )
    )
    result = {
        "answer": (
            mixed_greeting_response(mixed_greeting, answer)
            if mixed_greeting and primary_report is None and not structured_reports
            else answer
        ),
        "intent": intent,
        "content_type": (
            "structured_report"
            if primary_report is not None or structured_reports
            else "plain_text"
        ),
        "scope": overview["scope"],
        "captured_at": overview["captured_at"],
        "evidence": evidence,
        "sources": [
            source
            for report in (
                structured_reports
                if combined_analytics
                else ([primary_report] if primary_report else [])
            )
            for source in report.get("sources", [])
        ],
        "report": primary_report,
        "reports": structured_reports if combined_analytics else None,
        "schema_version": 2 if combined_analytics else 1,
        "model": public_model_metadata(explanation_raw),
    }
    _record_intelligence_interaction(settings_db, current_user, payload.question, result)
    return result
