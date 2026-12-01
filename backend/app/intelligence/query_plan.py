from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Literal

from app.intelligence.conversation import (
    classify_conversation,
    conversation_response,
)


from app.intelligence.time_range import (
    parse_after_hours_reporting_period,
    parse_reporting_period,
)

social_response = conversation_response
_DATE_EXPRESSION = (
    r"(?:20\d{2}-\d{2}-\d{2}|"
    r"\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|"
    r"mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|"
    r"sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
    r"(?:\s+20\d{2})?|"
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
    r"jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|"
    r"nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:,?\s+20\d{2})?)"
)

Domain = Literal[
    "current_occupancy",
    "historical_occupancy",
    "occupancy_comparison",
    "energy_consumption",
    "instantaneous_power",
    "historical_energy",
    "lighting_status",
    "device_status",
    "processor_firmware",
    "processor_inventory",
    "after_hours_meeting_rooms",
    "historical_after_hours_meeting_rooms",
    "sensor_status",
    "alarm_history",
    "area_utilisation",
    "floor_comparison",
    "combined_analytics",
    "building_summary",
    "local_documents",
    "greeting",
    "conversation",
    "unsupported",
]


@dataclass
class QueryPlan:
    domains: list[Domain] = field(default_factory=list)
    reporting_period: dict | None = None
    asks_comparison: bool = False
    asks_instantaneous_power: bool = False
    asks_per_area: bool = False
    alert_type: str | None = None
    alert_question: str | None = None
    alert_limit: int = 1
    asks_forecast: bool = False


def is_greeting(question: str) -> bool:
    return classify_conversation(question) == "greeting"


def asks_unoccupied(question: str) -> bool:
    return re.search(r"\bun(?:o)?ccupied\b", question, re.IGNORECASE) is not None


def asks_both_occupancy_states(question: str) -> bool:
    return asks_unoccupied(question) and re.search(
        r"\boccupied\b", question, re.IGNORECASE
    ) is not None


def asks_processor_firmware(question: str) -> bool:
    normalized = question.casefold()
    asks_version = re.search(
        r"\b(?:firmware|software|sw|versions?)\b", normalized
    ) is not None
    processor_or_floor_scope = re.search(r"\bprocessors?\b", normalized) is not None or (
        re.search(r"\b(?:by|per|each|all)\s+floors?\b", normalized) is not None
    )
    return asks_version and processor_or_floor_scope


def asks_processor_inventory(question: str) -> bool:
    normalized = question.casefold()
    asks_processor = re.search(r"\bprocessors?\b", normalized) is not None
    asks_inventory_field_or_action = re.search(
        r"\b(?:mac(?:\s*(?:ids?|addresses?))?|ip|ipv4|network|inventory|csv|export|download)\b",
        normalized,
    ) is not None
    return asks_processor and asks_inventory_field_or_action


def asks_after_hours_meeting_rooms(question: str) -> bool:
    normalized = question.casefold()
    asks_meeting_room = re.search(
        r"\b(?:meeting|conference|board|huddle)\s*[- ]?rooms?\b|\bboardrooms?\b",
        normalized,
    )
    asks_occupancy = re.search(r"\b(?:occupied|occupancy)\b", normalized)
    asks_after_hours = re.search(
        r"\b(?:after[\s-]+(?:(?:the|configured|employee|business|working|office)\s+){0,4}hours|"
        r"outside(?:\s+of)?\s+(?:(?:the|configured|employee|business|working|office)\s+){0,4}hours)\b",
        normalized,
    )
    return bool(asks_meeting_room and asks_occupancy and asks_after_hours)


def asks_historical_after_hours(
    question: str,
    reporting_period: dict | None = None,
) -> bool:
    normalized = question.casefold()
    period = reporting_period or parse_reporting_period(question)
    if period.get("label") != "today (default reporting period)":
        return True
    return re.search(
        r"\b(?:today|yesterday|this\s+week|last\s+week|previous\s+week|"
        r"past\s+week|"
        r"this\s+month|last\s+month|previous\s+month|this\s+year|"
        r"last\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|"
        r"last\s+\d+\s+(?:hours?|days?|weeks?|months?)|"
        r"specific\s+period|selected\s+period|specified\s+period|"
        r"date\s+range|historical|history)\b"
        rf"|{_DATE_EXPRESSION}",
        normalized,
    ) is not None


def plan_question(question: str) -> QueryPlan:
    normalized = question.casefold()
    plan = QueryPlan(reporting_period=parse_reporting_period(question))
    social = conversation_response(question)
    if social is not None:
        plan.domains = [social[0]]
        return plan
    if asks_after_hours_meeting_rooms(question):
        if asks_historical_after_hours(question, plan.reporting_period):
            plan.domains.append("historical_after_hours_meeting_rooms")
            plan.reporting_period = parse_after_hours_reporting_period(
                question,
                today=date.today(),
                parsed_period=plan.reporting_period,
            )
        else:
            plan.domains.append("after_hours_meeting_rooms")
        return plan

    plan.asks_comparison = "compare" in normalized
    plan.asks_instantaneous_power = any(
        term in normalized
        for term in ("instantaneous", "current power", " power now")
    ) or (
        "power" in normalized
        and not any(
            term in normalized
            for term in ("consumption", "consumed", "kwh", "wh", "energy")
        )
    )
    plan.asks_per_area = any(
        term in normalized for term in ("by area", "per area", "each area", "every area")
    )
    asks_utilization = bool(
        re.search(
            r"\b(?:non[\s-]?)?utili[sz](?:ation|ed|ing|e)\b",
            normalized,
        )
        or (
            re.search(r"\bcabins?\b", normalized)
            and any(term in normalized for term in ("percentage", "percent", "util"))
        )
        or any(
            term in normalized
            for term in (
                "room utilization",
                "rooms are used",
                "rooms or desks",
                "room or desk",
                "desk utilization",
                "workstation utilization",
                "spaces are available",
                "usually underused",
                "low utilization",
                "busy",
                "available capacity",
                "occupancy and utilization",
                "underused",
                "in use",
                "threshold",
                "rooms in",
                "cabins are",
                "in the cabin",
            )
        )
    )
    broad_space_utilization = any(
        term in normalized
        for term in (
            "room utilization",
            "rooms are used",
            "rooms or desks",
            "room or desk",
            "desk utilization",
            "workstation utilization",
            "spaces are available",
            "usually underused",
            "low utilization",
            "busy",
            "available capacity",
            "occupancy and utilization",
            "underused",
            "in use",
            "threshold",
            "rooms in",
            "cabins are",
            "in the cabin",
        )
    )
    asks_occupancy_percentage = bool(
        re.search(r"\boccup(?:ancy|ied)\b", normalized)
        and re.search(r"\bpercent(?:age)?\b", normalized)
    )
    asks_occupancy_rate_history_or_forecast = asks_occupancy_percentage and (
        any(
            term in normalized
            for term in (
                "tomorrow",
                "forecast",
                "predict",
                "prediction",
                "tentative",
                "estimate",
                "expected",
            )
        )
        or _implies_historical_occupancy(normalized)
    )
    asks_historical_cabin_occupancy = (
        bool(re.search(r"\bcabins?\b", normalized))
        and bool(re.search(r"\boccup(?:ancy|ied)\b", normalized))
        and _implies_historical_occupancy(normalized)
    )
    asks_utilization = (
        asks_utilization
        or asks_occupancy_rate_history_or_forecast
        or asks_historical_cabin_occupancy
    )
    if asks_utilization:
        plan.asks_instantaneous_power = False
    asks_live_current_occupancy = any(
        term in normalized
        for term in ("current", "currently", "live", "right now", "real-time")
    ) and not any(
        term in normalized
        for term in ("yesterday", "tomorrow", "forecast", "predict", "historical")
    ) and not _has_explicit_past_period(normalized)
    plan.asks_forecast = asks_utilization and (
        "tomorrow" in normalized
        or any(
            term in normalized
            for term in ("forecast", "predict", "prediction", "tentative", "estimate", "expected")
        )
    )

    domains: list[Domain] = []
    asks_energy_metric = bool(
        re.search(r"\b(?:energy|consumption|consumed|kwh|wh|kilowatt-hour)\b", normalized)
    )
    asks_room_or_space = bool(
        re.search(r"\b(?:rooms?|spaces?|meeting)\b", normalized)
    )
    if asks_utilization:
        domains.append(
            "area_utilisation"
            if broad_space_utilization
            or not asks_live_current_occupancy
            else "current_occupancy"
        )
    elif any(token in normalized for token in ("occup", "unoccupied", "utilization")) or (
        asks_room_or_space
        and not (plan.asks_instantaneous_power or asks_energy_metric)
    ):
        if _implies_historical_occupancy(normalized):
            domains.append("historical_occupancy")
        else:
            domains.append("current_occupancy")
    if any(
        token in normalized
        for token in ("energy", "consumption", "kwh", " kilowatt-hour")
    ) or (
        "power" in normalized
        and (
            any(token in normalized for token in ("consumption", "consumed"))
            or re.search(r"\bwh\b", normalized)
        )
    ):
        domains.append("historical_energy")
    elif plan.asks_instantaneous_power:
        domains.append("instantaneous_power")
    if (
        "historical_occupancy" in domains
        and "historical_energy" in domains
    ) or (plan.asks_comparison and len(domains) >= 2):
        if "combined_analytics" not in domains:
            domains.append("combined_analytics")
    if asks_processor_inventory(question):
        domains.append("processor_inventory")
    elif asks_processor_firmware(question):
        domains.append("processor_firmware")
    elif any(token in normalized for token in ("device", "processor", "offline", "online")):
        domains.append("device_status")
    if "sensor" in normalized and "occup" not in normalized:
        domains.append("sensor_status")
    if any(
        token in normalized
        for token in (
            "alarm",
            "incident",
            "fault",
            "alert",
            "failure",
            "failed",
            "other warning",
            "other warnings",
        )
    ) or (
        any(
            token in normalized
            for token in (
                "not responding",
                "unreachable",
                "offline device",
                "offline processor",
            )
        )
        and any(
            token in normalized
            for token in ("device", "processor", "sensor", "module")
        )
    ):
        domains.append("alarm_history")
        plan.alert_type = requested_alert_type(normalized)
        if re.search(r"\blong[\s-]+pending\b", normalized):
            plan.alert_question = "long_pending"
        elif re.search(r"\blongest[\s-]+pending\b", normalized):
            plan.alert_question = "longest_pending"
        elif re.search(
            r"\b(?:latest|most recent)\s+(?:active|unresolved)\s+alerts?\b",
            normalized,
        ):
            plan.alert_question = "latest_active"
            plan.alert_limit = 5 if re.search(r"\balerts\b", normalized) else 1
        elif re.search(
            r"\b(?:latest|most recent)\s+alerts?\b|\bmost recent alert\b",
            normalized,
        ):
            plan.alert_question = "most_recent"
            plan.alert_limit = 5 if re.search(r"\balerts\b", normalized) else 1
        elif any(
            term in normalized
            for term in ("recommend", "address first", "prioritize", "priority order")
        ):
            plan.alert_question = "recommendations"
    if any(token in normalized for token in ("light", "lighting")):
        domains.append("lighting_status")
    if not domains:
        domains.append("unsupported")
    plan.domains = domains
    return plan


def requested_alert_type(normalized_question: str) -> str | None:
    """Resolve explicit canonical alert categories without guessing from vague terms."""
    normalized = normalized_question.casefold()
    if re.search(r"\bprocessor(?:s)?\b", normalized):
        return "Processor Not Responding"
    if re.search(r"\b(device|devices|sensor|sensors|module|modules)\b", normalized):
        return "Device Not Responding"
    if re.search(r"\bballast(?:s)?\b", normalized):
        return "Ballast Failure"
    if re.search(r"\blamp(?:s)?\b", normalized):
        return "Lamp Failure"
    if re.search(r"\bother warnings?\b", normalized):
        return "Other Warnings"
    return None


def _implies_historical_occupancy(normalized: str) -> bool:
    if any(
        marker in normalized
        for marker in (
            "yesterday",
            "last week",
            "last month",
            "last 7 days",
            "last 24 hours",
            "last saturday",
            "during",
            " was ",
            "history",
            "historical",
            "over time",
            "remained",
            "unused",
            "by hour",
            "hourly",
            "peak",
            "quietest",
            "this week",
            "this month",
            "today",
        )
    ):
        return True
    return bool(
        re.search(r"\b(?:last|past)\s+\d+\s+(?:hours?|days?|weeks?|months?)\b", normalized)
        or re.search(r"\bat\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)\b", normalized)
        or re.search(
            r"\blast\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b",
            normalized,
        )
        or re.search(
            r"\b20\d{2}-\d{2}-\d{2}\b"
            r".*\b(?:to|through|until|and)\b.*\b20\d{2}-\d{2}-\d{2}\b",
            normalized,
        )
        or re.search(
            rf"\b(?:from|between)\s+{_DATE_EXPRESSION}\s+"
            rf"(?:to|through|until|and)\s+{_DATE_EXPRESSION}\b",
            normalized,
        )
        or re.search(
            r"\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|"
            r"jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|"
            r"oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*,?\s+20\d{2}\b",
            normalized,
        )
    )


def _has_explicit_past_period(normalized: str) -> bool:
    return any(
        marker in normalized
        for marker in (
            "yesterday",
            "last week",
            "last month",
            "last year",
            "last night",
            "past week",
            "past month",
            "past year",
        )
    ) or bool(
        re.search(
            r"\blast\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b",
            normalized,
        )
        or re.search(
            rf"\b(?:from|between)\s+{_DATE_EXPRESSION}\s+"
            rf"(?:to|through|until|and)\s+{_DATE_EXPRESSION}\b",
            normalized,
        )
        or re.search(
            r"\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|"
            r"jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|"
            r"oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*,?\s+20\d{2}\b",
            normalized,
        )
    )


def specialized_history_available(plan: QueryPlan, intent: str) -> bool:
    period = plan.reporting_period or {}
    if not period.get("supported"):
        return False
    if intent == "energy":
        return True
    if intent == "occupancy" and "historical_occupancy" in plan.domains:
        return True
    return False
