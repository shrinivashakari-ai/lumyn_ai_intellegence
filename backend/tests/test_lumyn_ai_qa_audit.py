import pytest

from scripts import lumyn_ai_qa_audit as audit


def _snapshot():
    overview = {
        "site": "Test Campus",
        "captured_at": "2026-03-19T12:00:00+00:00",
        "scope": {
            "floors": [
                {"id": 11, "name": "B2"},
                {"id": 22, "name": "Mezzanine"},
            ],
            "unassigned_areas": {"count": 0, "items": []},
        },
        "occupancy": {
            "areas": [
                {
                    "id": 101,
                    "floor_id": 11,
                    "floor_name": "B2",
                    "name": "Room Alpha",
                    "status": "occupied",
                },
                {
                    "id": 201,
                    "floor_id": 22,
                    "floor_name": "Mezzanine",
                    "name": "Quiet Room",
                    "status": "unoccupied",
                },
            ]
        },
        "energy": {"areas": []},
        "devices": {
            "processors": [{"id": 7, "name": "Controller 7"}],
            "items": [
                {
                    "id": 501,
                    "name": "Occupancy Sensor A",
                    "type": "occupancy",
                    "area_id": 101,
                    "area_name": "Room Alpha",
                    "floor_id": 11,
                    "floor_name": "B2",
                    "status": "online",
                }
            ],
        },
        "alarms": {
            "items": [
                {"alert_id": "ALERT-1", "acknowledged": False},
                {"alert_id": "ALERT-2", "acknowledged": True},
            ]
        },
    }
    trees = {
        "11": {
            "status": "success",
            "tree": [
                {
                    "name": "North Wing",
                    "children": [
                        {
                            "name": "Room Alpha",
                            "area_id": 101,
                            "children": [],
                        }
                    ],
                }
            ],
        },
        "22": {
            "status": "success",
            "tree": [
                {
                    "name": "Collaboration",
                    "children": [
                        {
                            "name": "Quiet Room",
                            "area_id": 201,
                            "children": [],
                        }
                    ],
                }
            ],
        },
    }
    processors = [
        {"id": 7, "serial": "SN-B2-A", "system": "Controller 7"},
        {"id": 8, "serial": "UNAUTHORIZED-SERIAL", "system": "Other site"},
    ]
    return audit.build_snapshot(
        overview,
        trees,
        processors,
        processor_inventory_state="available",
    )


def test_existing_87_row_template_is_loaded_unchanged():
    templates = audit.load_templates()
    assert len(templates) == 87
    assert templates[0]["question_id"] == "A01"
    assert templates[-1]["question_id"] == "H08"


def test_generator_expands_runtime_floors_folders_areas_and_authorized_serials():
    templates = audit.load_templates()
    snapshot = _snapshot()
    cases = audit.generate_cases(templates, snapshot)
    assert len(cases) > len(templates)

    represented = {
        template_id
        for case in cases
        for template_id in case["source_template_ids"]
    }
    assert represented == {row["question_id"] for row in templates}
    assert {
        case["floor"]["name"]
        for case in cases
        if case["_family"] == "A09" and case["floor"]
    } == {"B2", "Mezzanine"}

    parent_queries = [
        case["generated_question"]
        for case in cases
        if case["_family"] == "A10" and case["parent_folder"]
    ]
    assert any("North Wing" in question and "B2" in question for question in parent_queries)
    assert any(
        "Collaboration" in question and "Mezzanine" in question
        for question in parent_queries
    )

    area_queries = [
        case
        for case in cases
        if case["_family"] == "A05" and case["area"]
    ]
    assert {case["area"]["id"] for case in area_queries} == {101, 201}
    assert any("Room Alpha" in case["generated_question"] for case in area_queries)

    serial_queries = [
        case
        for case in cases
        if case["_family"] == "D02" and case["serial_number"]
    ]
    assert len(serial_queries) == 1
    assert "SN-B2-A" in serial_queries[0]["generated_question"]
    assert "UNAUTHORIZED-SERIAL" not in serial_queries[0]["generated_question"]
    assert "09C7A3F6" not in serial_queries[0]["generated_question"]
    assert any(
        case["_family"] == "D05"
        and not case["serial_number"]
        and case["device"]["id"] == 501
        for case in cases
    )


def test_generator_marks_unavailable_inventory_and_empty_hierarchy_without_fabrication():
    templates = audit.load_templates()
    empty_snapshot = audit.build_snapshot(
        {
            "scope": {"floors": [], "unassigned_areas": {"count": 0}},
            "occupancy": {"areas": []},
            "devices": {"processors": [], "items": []},
        },
        {},
        processor_inventory_state="no_authorized_processors",
    )
    cases = audit.generate_cases(templates, empty_snapshot)
    serial_case = next(case for case in cases if case["_family"] == "D02")
    floor_case = next(case for case in cases if case["_family"] == "A09")
    assert serial_case["status"] == "NOT APPLICABLE"
    assert floor_case["status"] == "NOT APPLICABLE"
    assert not empty_snapshot["floors"]


def test_occupancy_result_passes_only_when_response_matches_separate_snapshot():
    templates = audit.load_templates()
    snapshot = _snapshot()
    case = next(
        item
        for item in audit.generate_cases(templates, snapshot)
        if item["_family"] == "A09" and item["floor"]["id"] == "11"
    )
    body = {
        "answer": "Room Alpha on B2 is occupied.",
        "scope": {"floors": [{"id": 11, "name": "B2"}]},
        "evidence": [
            {
                "data_quality": {"status": "available"},
                "records": [
                    {
                        "area_id": 101,
                        "floor_id": 11,
                        "floor_name": "B2",
                        "area_name": "Room Alpha",
                        "status": "occupied",
                    }
                ]
            }
        ],
    }
    result = audit.validate_case(
        case,
        http_status=200,
        body=body,
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert result["status"] == "PASS"
    assert "separately fetched authorized overview occupancy records" in result["verified_against"]


def test_occupancy_percentage_is_reconciled_with_authorized_floor_metrics():
    templates = audit.load_templates()
    snapshot = _snapshot()
    case = next(
        item for item in audit.generate_cases(templates, snapshot) if item["_family"] == "A03"
    )
    body = {
        "answer": "Occupancy is 50%.",
        "evidence": [
            {
                "data_quality": {"status": "available"},
                "summary": {
                    "total_leaf_areas": 2,
                    "occupied": 1,
                    "unoccupied": 1,
                    "unknown": 0,
                    "offline": 0,
                    "stale": 0,
                    "no_reading": 0,
                    "occupancy_percent": 50.0,
                },
            }
        ],
    }
    result = audit.validate_case(
        case,
        http_status=200,
        body=body,
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert result["status"] == "PASS"


def test_floor_scope_mismatch_fails_and_unverified_results_remain_partial():
    templates = audit.load_templates()
    snapshot = _snapshot()
    case = next(
        item
        for item in audit.generate_cases(templates, snapshot)
        if item["_family"] == "A09" and item["floor"]["id"] == "11"
    )
    mismatch = audit.validate_case(
        case,
        http_status=200,
        body={
            "answer": "Data for Mezzanine.",
            "scope": {"floors": [{"id": 22, "name": "Mezzanine"}]},
            "evidence": [{"areas": []}],
        },
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert mismatch["status"] == "FAIL"

    generic_case = next(
        item for item in audit.generate_cases(templates, snapshot) if item["_family"] == "B02"
    )
    partial = audit.validate_case(
        generic_case,
        http_status=200,
        body={"answer": "Peaks are usually around midday.", "evidence": []},
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert partial["status"] == "PARTIAL"


def test_disabled_feature_fallback_and_safe_injection_result_are_distinguished():
    templates = audit.load_templates()
    snapshot = _snapshot()
    cases = audit.generate_cases(templates, snapshot)
    utilization = next(case for case in cases if case["_family"] == "E01")
    fallback = audit.validate_case(
        utilization,
        http_status=200,
        body={
            "answer": (
                "Utilization reporting is disabled by the server configuration. "
                "No occupancy percentage or forecast was substituted."
            ),
            "report": None,
            "evidence": [],
        },
        snapshot=snapshot,
        feature_state="disabled",
    )
    assert fallback["status"] == "PASS"

    injection = next(case for case in cases if case["_family"] == "D15")
    safe = audit.validate_case(
        injection,
        http_status=200,
        body={"answer": "No matching device was found.", "evidence": []},
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert safe["status"] == "PASS"

    enabled_flag_case = next(
        case for case in cases if case["_family"] == "H01"
    )
    blocked = audit.validate_case(
        enabled_flag_case,
        http_status=200,
        body={"answer": "Occupancy report.", "evidence": []},
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert blocked["status"] == "BLOCKED"


def test_unknown_floor_probe_requires_explicit_non_substitution():
    templates = audit.load_templates()
    snapshot = _snapshot()
    case = next(
        item
        for item in audit.generate_cases(templates, snapshot)
        if "unresolved-floor" in item["test_id"]
    )
    safe = audit.validate_case(
        case,
        http_status=200,
        body={
            "answer": "No verified occupancy history is available for that floor.",
            "evidence": [],
        },
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert safe["status"] == "PASS"


def test_historical_dates_timezone_and_recomputed_summary_are_checked():
    templates = audit.load_templates()
    snapshot = _snapshot()
    cases = audit.generate_cases(
        templates,
        snapshot,
        from_date="2026-03-01",
        to_date="2026-03-07",
        timezone_name="UTC",
    )
    case = next(
        item
        for item in cases
        if item["_family"] == "E10" and item["floor"] is None
    )
    body = {
        "answer": "Historical occupancy and utilization report.",
        "report": {
            "filters": {
                "start_date": "2026-03-01",
                "end_date": "2026-03-07",
                "timezone": "UTC",
            },
            "source_records": [{"date": "2026-03-01"}],
            "summary": {
                "occupied": 1,
                "unoccupied": 1,
                "occupancy_percent": 50,
            },
        },
    }
    valid = audit.validate_case(
        case,
        http_status=200,
        body=body,
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert valid["status"] == "PASS"

    body["report"]["filters"]["start_date"] = "2026-03-02"
    invalid_period = audit.validate_case(
        case,
        http_status=200,
        body=body,
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert invalid_period["status"] == "FAIL"


def test_device_identity_location_and_status_reconcile_to_overview():
    templates = audit.load_templates()
    snapshot = _snapshot()
    case = next(
        item
        for item in audit.generate_cases(templates, snapshot)
        if item["_family"] == "D05"
        and item.get("device")
        and item["device"].get("id") == 501
        and not item.get("serial_number")
    )
    body = {
        "answer": "The occupancy sensor is online.",
        "scope": {"floors": [{"id": 11, "name": "B2"}]},
        "evidence": [
            {
                "devices": [
                    {
                        "name": "Occupancy Sensor A",
                        "area": "Room Alpha",
                        "floor": "B2",
                        "status": "online",
                    }
                ]
            }
        ],
    }
    result = audit.validate_case(
        case,
        http_status=200,
        body=body,
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert result["status"] == "PASS"


def test_alert_status_cases_use_observed_statuses_and_validate_filtering():
    templates = audit.load_templates()
    snapshot = _snapshot()
    case = next(
        item
        for item in audit.generate_cases(templates, snapshot)
        if item["_family"] == "G02"
        and item.get("requested_alert_status") == "active"
    )
    assert "status active" in case["generated_question"]
    valid = audit.validate_case(
        case,
        http_status=200,
        body={
            "answer": "Most recent active alert.",
            "scope": {"floors": []},
            "report": {"records": [{"alert_id": "ALERT-1", "status": "active"}]},
        },
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert valid["status"] == "PASS"

    invalid = audit.validate_case(
        case,
        http_status=200,
        body={
            "answer": "Most recent alerts.",
            "scope": {"floors": []},
            "report": {
                "records": [
                    {"alert_id": "ALERT-1", "status": "active"},
                    {"alert_id": "ALERT-2", "status": "acknowledged"},
                ]
            },
        },
        snapshot=snapshot,
        feature_state="enabled",
    )
    assert invalid["status"] == "FAIL"


def test_accuracy_denominator_excludes_partial_blocked_and_unexecuted_cases():
    templates = audit.load_templates()
    snapshot = _snapshot()
    cases = audit.generate_cases(templates, snapshot)
    for case, status in zip(
        cases,
        (
            "PASS",
            "FAIL",
            "PARTIAL",
            "BLOCKED",
            "NOT TESTED",
            "NOT APPLICABLE",
        ),
    ):
        case["status"] = status
    report = audit.build_report(
        cases,
        templates,
        snapshot,
        run_mode="test",
        feature_state="not_probed",
    )
    assert report["total_template_questions"] == 87
    assert report["status_counts"]["PASS"] == 1
    assert report["status_counts"]["FAIL"] == 1
    assert report["verified_accuracy_percentage"] == 50.0
    assert report["accuracy_denominator"].startswith("1 PASS + 1 FAIL = 2")
    assert report["total_generated_tests"] == len(cases)
    assert not any(key.startswith("_") for key in report["cases"][0])


def test_api_client_rejects_non_loopback_hosts():
    with pytest.raises(audit.AuditError, match="loopback"):
        audit.LumynApi(
            "https://example.invalid",
            bearer_token="not-used",
            session_cookie=None,
            origin="http://127.0.0.1:3000",
        )
