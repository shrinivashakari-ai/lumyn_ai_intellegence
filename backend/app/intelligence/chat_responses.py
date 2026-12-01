from __future__ import annotations

from typing import Any


def _area_name(record: dict[str, Any]) -> str:
    return record.get("area_name") or f"Area {record.get('area_id')}"


def _matched_area_records(dashboard_report: dict[str, Any]) -> list[dict[str, Any]]:
    return list(dashboard_report.get("records") or [])


def _format_area_power_list(records: list[dict[str, Any]]) -> str:
    parts = []
    for record in records:
        power = record.get("current_power_w")
        freshness = record.get("freshness", "unknown")
        observed_at = record.get("observed_at")
        if power is None:
            parts.append(f"{_area_name(record)}: no saved power reading")
        elif freshness == "fresh":
            parts.append(f"{_area_name(record)}: {power} W (fresh)")
        elif freshness == "stale":
            last_seen = f"; last reported {observed_at}" if observed_at else ""
            parts.append(f"{_area_name(record)}: {power} W (stale{last_seen})")
        else:
            last_seen = f"; last reported {observed_at}" if observed_at else ""
            parts.append(
                f"{_area_name(record)}: {power} W "
                f"(freshness unknown{last_seen})"
            )
    return "; ".join(parts)


def energy_dashboard_chat_answer(
    question: str,
    dashboard_report: dict[str, Any],
) -> tuple[str, list[dict[str, Any]]]:
    reporting_period = dashboard_report.get("filters", {}).get("reporting_period", {})
    highest_area = dashboard_report.get("summary", {}).get("highest_consuming_area")
    summary = dashboard_report.get("summary", {})
    area_count = summary.get("area_count", 0)
    records = _matched_area_records(dashboard_report)
    normalized = question.casefold()
    asks_power = any(
        term in normalized
        for term in ("power", "instantaneous", "right now", "currently")
    )
    asks_savings = any(term in normalized for term in ("saving", "saved"))
    asks_ranking = any(
        term in normalized
        for term in ("most", "highest", "more", "top", "rank")
    )

    if dashboard_report.get("availability") == "unavailable":
        if asks_power:
            answer = "No areas matching the requested scope were found, so current power cannot be reported."
        elif asks_savings:
            answer = "No dashboard energy-savings readings are available for the selected areas."
        else:
            answer = (
                "No dashboard energy readings are available for the requested "
                f"scope and reporting period ({reporting_period.get('label', 'unknown')}). "
                "No values have been inferred."
            )
    elif asks_power:
        current_power = summary.get("current_power_w")
        fresh_readings = summary.get("fresh_area_power_readings", 0)
        stale_readings = summary.get("stale_area_power_readings", 0)
        unknown_freshness_readings = summary.get(
            "unknown_freshness_area_power_readings", 0
        )
        known_readings = summary.get("known_area_power_readings", fresh_readings)
        missing_readings = summary.get(
            "areas_without_power_reading",
            max(0, area_count - known_readings),
        )
        highest_power_area = summary.get("highest_power_area")
        if highest_power_area and asks_ranking:
            answer = (
                f"The highest fresh current power is in "
                f"{highest_power_area['area_name']} "
                f"({highest_power_area['current_power_w']} W). "
                "Accumulated energy is ranked separately."
            )
        elif current_power is not None:
            answer = (
                f"Latest reported power totals {current_power} W across "
                f"{known_readings} of {area_count} selected area(s): "
                f"{fresh_readings} fresh, {stale_readings} stale, "
                f"{unknown_freshness_readings} with unknown freshness, and "
                f"{missing_readings} without a saved reading. Stale values "
                "are last-known readings, not confirmed live power. This "
                "snapshot is separate from the historical reporting period."
            )
            fresh_power = summary.get("fresh_current_power_w")
            stale_power = summary.get("stale_current_power_w")
            if fresh_power is not None or stale_power is not None:
                answer += (
                    f" Fresh subtotal: {fresh_power or 0} W; "
                    f"stale last-known subtotal: {stale_power or 0} W."
                )
            if records:
                answer += " Areas: " + _format_area_power_list(records) + "."
        else:
            answer = (
                f"No saved current-power readings are available for the "
                f"{area_count} selected area(s)."
            )
            if records:
                answer += " Areas: " + _format_area_power_list(records) + "."
    elif dashboard_report.get("filters", {}).get("comparison_period"):
        comparison = dashboard_report["summary"]
        primary_wh = comparison.get("period_consumption_wh")
        previous_wh = comparison.get("comparison_period_consumption_wh")
        if primary_wh is not None and previous_wh is not None:
            delta_wh = comparison.get("energy_change_wh")
            delta_percent = comparison.get("energy_change_percent")
            direction = (
                "increased" if delta_wh > 0 else "decreased" if delta_wh < 0 else "was unchanged"
            )
            answer = (
                f"Energy consumption today was {primary_wh} Wh versus "
                f"{previous_wh} Wh yesterday. It {direction} by "
                f"{abs(delta_wh)} Wh"
                + (f" ({abs(delta_percent)}%)." if delta_percent is not None else ".")
                + " Current power is reported separately."
            )
        else:
            answer = (
                "The dashboard does not have enough readings to compare today's "
                "and yesterday's energy consumption."
            )
    elif asks_savings:
        savings = summary.get("energy_savings")
        savings_unit = summary.get("energy_savings_unit")
        highest_savings_area = summary.get("highest_savings_area")
        if highest_savings_area and asks_ranking:
            answer = (
                f"The highest dashboard energy savings are in "
                f"{highest_savings_area['area_name']} "
                f"({highest_savings_area['energy_savings']} "
                f"{highest_savings_area['energy_savings_unit']})."
            )
        elif savings is not None:
            answer = (
                f"Dashboard energy savings for "
                f"{reporting_period.get('label', 'the selected period')} "
                f"are {savings} {savings_unit} across {area_count} selected area(s). "
                "A savings percentage is not available from this source."
            )
            saving_parts = [
                f"{_area_name(rec)}: {rec.get('energy_savings')} {savings_unit}"
                for rec in records
                if rec.get("energy_savings") is not None
            ]
            if saving_parts:
                answer += " Areas: " + "; ".join(saving_parts) + "."
        else:
            answer = "Dashboard energy savings are unavailable for this scope and period."
    elif highest_area:
        period_consumption = summary.get("period_consumption")
        energy_unit = summary.get("energy_unit") or ""
        answer = (
            f"Dashboard energy consumption for {reporting_period.get('label', 'the selected period')} "
            f"is {period_consumption} {energy_unit} across {area_count} selected area(s). "
            f"The highest-consuming area is {highest_area['area_name']} "
            f"({highest_area['energy_consumption']} {highest_area['energy_unit']}). "
            "Current power is reported separately."
        )
        consumption_parts = [
            f"{_area_name(rec)}: {rec.get('energy_consumption')} {energy_unit}"
            for rec in records
            if rec.get("energy_consumption") is not None
        ]
        if consumption_parts:
            answer += " Areas: " + "; ".join(consumption_parts) + "."
    else:
        answer = (
            f"No accumulated energy readings are available for "
            f"{reporting_period.get('label', 'the selected period')} across "
            f"{area_count} selected area(s); "
            "current power is a separate metric."
        )

    evidence = [
        {
            "source": dashboard_report["source"],
            "reporting_period": reporting_period,
            "summary": dashboard_report.get("summary", {}),
            "top_areas": dashboard_report.get("records", [])[:10],
        }
    ]
    return answer, evidence


def format_combined_analytics_answer(
    occupancy_answer: str | None,
    energy_answer: str | None,
    period_label: str | None = None,
) -> str:
    parts: list[str] = []
    if period_label:
        parts.append(f"Combined analytics for {period_label}:")
    if occupancy_answer:
        parts.append(f"**Occupancy.** {occupancy_answer}")
    if energy_answer:
        parts.append(f"**Energy.** {energy_answer}")
    if not parts:
        return (
            "No verified occupancy or energy history is available for the selected scope and period."
        )
    return " ".join(parts)
