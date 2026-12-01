from app.intelligence.occupancy_hierarchy import (
    build_live_occupancy_hierarchy_report,
    format_live_occupancy_answer,
)
from app.intelligence.reports import build_structured_report
from datetime import datetime
from types import SimpleNamespace

from app.crud.energy_stats_optimized import _clipped_occupancy_interval_seconds
from app.crud.area_tree import merge_area_trees
from app.intelligence.service import refresh_live_occupancy


CAPTURED_AT = "2026-03-19T12:00:00+00:00"


def test_area_tree_merge_keeps_same_area_code_from_distinct_processors_separate():
    merged = merge_area_trees(
        [
            {
                "area_code": 1,
                "processor_id": 7,
                "name": "Processor A",
                "children": [
                    {
                        "area_code": 101,
                        "processor_id": 7,
                        "area_id": 11,
                        "name": "Room A",
                        "children": [],
                    }
                ],
            },
            {
                "area_code": 1,
                "processor_id": 8,
                "name": "Processor B",
                "children": [
                    {
                        "area_code": 101,
                        "processor_id": 8,
                        "area_id": 21,
                        "name": "Room B",
                        "children": [],
                    }
                ],
            },
        ]
    )

    assert len(merged["children"]) == 2
    assert {
        child["area_id"]
        for root in merged["children"]
        for child in root["children"]
    } == {11, 21}


def _fixtures():
    floors = [{"id": 3, "name": "3rd Floor"}]
    areas = [
        {
            "id": 10,
            "floor_id": 3,
            "processor_id": 7,
            "code": "100",
            "name": "Workstations",
            "is_leaf": False,
        },
        {
            "id": 11,
            "floor_id": 3,
            "processor_id": 7,
            "code": "101",
            "name": "Workstation 101",
            "is_leaf": True,
        },
        {
            "id": 12,
            "floor_id": 3,
            "processor_id": 7,
            "code": "102",
            "name": "Workstation 102",
            "is_leaf": True,
        },
    ]
    trees_by_floor = {
        3: [
            {
                "area_id": 10,
                "area_code": 100,
                "processor_id": 7,
                "name": "Workstations",
                "children": [
                    {
                        "area_id": 11,
                        "area_code": 101,
                        "processor_id": 7,
                        "name": "Workstation 101",
                        "children": [],
                    },
                    {
                        "area_id": 12,
                        "area_code": 102,
                        "processor_id": 7,
                        "name": "Workstation 102",
                        "children": [],
                    },
                ],
            }
        ]
    }
    occupancy_rows = [
        {
            "area_id": 11,
            "floor_id": 3,
            "status": "occupied",
            "observed_at": None,
            "last_known_status": "occupied",
            "last_reading_freshness": "stale",
        },
        {
            "area_id": 12,
            "floor_id": 3,
            "status": "unoccupied",
            "observed_at": None,
            "last_known_status": "unoccupied",
            "last_reading_freshness": "fresh",
        },
    ]
    group_mappings = [
        {"name": "Workstations", "area_id": 10, "floor_id": 3},
    ]
    return floors, trees_by_floor, areas, occupancy_rows, group_mappings


def test_parent_and_group_occupancy_counts_unique_leaf_areas():
    floors, trees, areas, statuses, mappings = _fixtures()

    report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy on the workstation 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    assert report["availability"] == "available"
    assert report["selection"]["kind"] == "area_group"
    assert report["summary"] == {
        "total_leaf_areas": 2,
        "occupied": 1,
        "unoccupied": 1,
        "unknown": 0,
        "offline": 0,
        "stale": 0,
        "no_reading": 0,
        "stale_last_readings": 1,
        "occupancy_percent": 50.0,
    }
    assert len(report["records"]) == 2
    parent = report["floors"][0]["records"][0]
    assert parent["is_group"] is True
    assert parent["summary"]["total_leaf_areas"] == 2
    assert len(parent["children"]) == 2
    assert "2 unique leaf areas" in format_live_occupancy_answer(report)
    structured = build_structured_report(
        "occupancy",
        "What is current occupancy on the workstation 3rd Floor?",
        {
            "captured_at": CAPTURED_AT,
            "scope": {"floors": floors},
            "occupancy": {"hierarchy_report": report, "areas": []},
        },
    )
    assert structured["summary"]["total_leaf_areas"] == 2
    assert structured["groups"][0]["records"][0]["is_group"] is True
    assert len(structured["sources"]) == 4


def test_floor_name_in_area_label_does_not_narrow_floor_occupancy():
    floors = [{"id": 21, "name": "1st Floor"}]
    areas = [
        {
            "id": 111,
            "floor_id": 21,
            "processor_id": 7,
            "code": "101",
            "name": "1st FLOOR PASSAGE AWN",
            "is_leaf": True,
        },
        {
            "id": 112,
            "floor_id": 21,
            "processor_id": 7,
            "code": "102",
            "name": "Lobby",
            "is_leaf": True,
        },
    ]
    trees_by_floor = {
        21: [
            {
                "name": "1st Floor",
                "children": [
                    {
                        "area_id": 111,
                        "area_code": "101",
                        "processor_id": 7,
                        "name": "1st FLOOR PASSAGE AWN",
                        "children": [],
                    },
                    {
                        "area_id": 112,
                        "area_code": "102",
                        "processor_id": 7,
                        "name": "Lobby",
                        "children": [],
                    },
                ],
            }
        ]
    }
    occupancy_rows = [
        {"area_id": 111, "floor_id": 21, "status": "occupied"},
        {"area_id": 112, "floor_id": 21, "status": "unoccupied"},
    ]

    report = build_live_occupancy_hierarchy_report(
        "Which areas are unoccupied and occupied on the 1st floor?",
        floors,
        trees_by_floor,
        areas,
        occupancy_rows,
        [],
        CAPTURED_AT,
    )

    assert report["selection"]["kind"] == "floor"
    assert report["selection"]["area_ids"] == [111, 112]
    assert report["summary"]["occupied"] == 1
    assert report["summary"]["unoccupied"] == 1


def test_unresolved_named_live_group_explains_hierarchy_mapping_issues():
    report = {
        "availability": "unavailable",
        "selection": {
            "kind": "area",
            "name": "OPEN OFFICE",
            "floor_ids": [24],
            "area_ids": [],
            "not_found": False,
        },
        "data_quality": {
            "status": "insufficient_hierarchy",
            "issues": {
                "unknown_area_ids": 51,
                "unmapped_tree_leaves": 39,
            },
        },
        "records": [],
    }

    answer = format_live_occupancy_answer(
        report,
        "What is the current occupancy on the open office 3rd Floor?",
    )

    assert 'live area "OPEN OFFICE" was recognized' in answer
    assert "no authorized leaf areas were resolved" in answer
    assert "51 unknown area IDs" in answer
    assert "39 unmapped tree leaves" in answer
    assert "no saved or historical fallback was used" in answer


def test_plural_cabin_query_matches_singular_live_group_name():
    for folder_name in ("CABIN", "Cabin", "cAbIn", "CABINS", "Cabins", "cabins"):
        for query_name in ("CABIN", "cabin", "caBIN", "cabins", "caBINs"):
            floors, trees_by_floor, areas, occupancy_rows, _ = _fixtures()
            trees_by_floor[3][0]["name"] = folder_name
            areas[0]["name"] = folder_name
            group_mappings = [
                {"name": folder_name, "area_id": 10, "floor_id": 3},
            ]

            report = build_live_occupancy_hierarchy_report(
                f"What is the current occupancy on the {query_name} 3rd Floor?",
                floors,
                trees_by_floor,
                areas,
                occupancy_rows,
                group_mappings,
                CAPTURED_AT,
            )

            assert report["availability"] == "available", (folder_name, query_name)
            assert report["selection"]["kind"] == "area_group", (folder_name, query_name)
            assert report["selection"]["area_ids"] == [11, 12], (folder_name, query_name)
            assert report["summary"]["occupied"] == 1
            assert report["summary"]["unoccupied"] == 1


def test_generic_meeting_room_query_matches_capacity_named_parent_groups():
    floors, trees, areas, statuses, mappings = _fixtures()
    areas[0].update(name="12 Pax Meeting", code="100")
    trees[3][0].update(name="12 Pax Meeting", area_code=100)
    areas.extend(
        [
            {
                "id": 13,
                "floor_id": 3,
                "processor_id": 7,
                "code": "103",
                "name": "4 Pax Meeting Room",
                "is_leaf": False,
            },
            {
                "id": 14,
                "floor_id": 3,
                "processor_id": 7,
                "code": "104",
                "name": "Meeting Room 3",
                "is_leaf": True,
            },
        ]
    )
    trees[3].append(
        {
            "area_id": 13,
            "area_code": 103,
            "processor_id": 7,
            "name": "4 Pax Meeting Room",
            "children": [
                {
                    "area_id": 14,
                    "area_code": 104,
                    "processor_id": 7,
                    "name": "Meeting Room 3",
                    "children": [],
                }
            ],
        }
    )
    statuses.append(
        {
            "area_id": 14,
            "floor_id": 3,
            "status": "unoccupied",
            "observed_at": None,
            "last_known_status": "unoccupied",
            "last_reading_freshness": "fresh",
        }
    )
    mappings[:] = [
        {"name": "12 Pax Meeting", "area_id": 10, "floor_id": 3},
        {"name": "4 Pax Meeting Room", "area_id": 13, "floor_id": 3},
    ]

    broad_report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy in meeting rooms on the 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )
    capacity_report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy in the 12 pax meeting room on the 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )
    tree_only_report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy in meeting rooms on the 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        [],
        CAPTURED_AT,
    )
    specific_room_report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy in Meeting Room 3 on the 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    assert broad_report["selection"]["area_ids"] == [11, 12, 14]
    assert broad_report["selection"]["name"] == (
        "12 Pax Meeting, 4 Pax Meeting Room"
    )
    assert broad_report["summary"]["total_leaf_areas"] == 3
    assert capacity_report["selection"]["area_ids"] == [11, 12]
    assert tree_only_report["selection"]["area_ids"] == [11, 12, 14]
    assert specific_room_report["selection"]["area_ids"] == [14]


def test_cabin_parent_query_returns_verified_children_and_unknown_coverage():
    floors = [{"id": 3, "name": "3rd Floor"}]
    child_areas = [
        (119, "CONFERENCE ROOM OS-01/02", "5188"),
        (122, "LOBBY AREA", "5898"),
        (123, "PASSAGE AREA", "5201"),
        (124, "TANAYA CABIN", "5162"),
        (127, "PRAJWAL CABIN", "5175"),
    ]
    areas = [
        {
            "id": area_id,
            "floor_id": 3,
            "processor_id": 7,
            "code": area_code,
            "name": name,
            "is_leaf": True,
        }
        for area_id, name, area_code in child_areas
    ]
    tree = [{
        "name": "CABIN",
        "children": [
            {
                "area_id": area_id,
                "area_code": area_code,
                "processor_id": 7,
                "name": name,
                "children": [],
            }
            for area_id, name, area_code in child_areas
        ],
    }]
    live_statuses = [
        {"area_id": 119, "floor_id": 3, "status": "unoccupied"},
        {"area_id": 124, "floor_id": 3, "status": "unoccupied"},
        {"area_id": 127, "floor_id": 3, "status": "occupied"},
    ]
    question = "What is the current occupancy on the CABIN 3rd Floor?"

    report = build_live_occupancy_hierarchy_report(
        question,
        floors,
        {3: tree},
        areas,
        live_statuses,
        [],
        CAPTURED_AT,
    )
    answer = format_live_occupancy_answer(report, question)

    assert report["availability"] == "partial"
    assert report["selection"]["area_ids"] == [119, 122, 123, 124, 127]
    assert report["data_quality"]["coverage"]["expected_area_count"] == 5
    assert report["data_quality"]["coverage"]["verified_reading_count"] == 3
    assert report["data_quality"]["coverage"]["unknown_area_count"] == 2
    assert "CONFERENCE ROOM OS-01/02 (3rd Floor): unoccupied" in answer
    assert "TANAYA CABIN (3rd Floor): unoccupied" in answer
    assert "PRAJWAL CABIN (3rd Floor): occupied" in answer
    assert "3 verified / 5 expected; 2 unknown" in answer
    assert "No aggregate total or percentage is reported." in answer


def test_group_mapping_without_tree_descendants_falls_back_to_exact_live_folder():
    floors, trees_by_floor, areas, occupancy_rows, _ = _fixtures()
    mismatched_group_mapping = [
        {"name": "Workstations", "area_id": 999, "floor_id": 3},
    ]

    report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy on the workstation 3rd Floor?",
        floors,
        trees_by_floor,
        areas,
        occupancy_rows,
        mismatched_group_mapping,
        CAPTURED_AT,
    )
    answer = format_live_occupancy_answer(
        report,
        "What is the current occupancy on the workstation 3rd Floor?",
    )

    assert report["availability"] == "partial"
    assert report["selection"]["kind"] == "area_group"
    assert report["selection"]["area_ids"] == [11, 12]
    assert report["summary"]["occupancy_percent"] is None
    assert report["data_quality"]["issues"]["area_group_mapping_unresolved"] == 1
    assert report["data_quality"]["coverage"] == {
        "basis": "discovered live hierarchy leaf areas",
        "expected_area_count": 2,
        "verified_reading_count": 2,
        "unknown_area_count": 0,
    }
    assert "Workstation 101 (3rd Floor): occupied" in answer
    assert "Workstation 102 (3rd Floor): unoccupied" in answer
    assert "area-group mapping did not resolve" in answer.lower()
    assert "no aggregate total is reported" in answer.lower()


def test_group_tree_fallback_keeps_unmapped_descendants_unknown():
    floors, trees_by_floor, areas, occupancy_rows, mappings = _fixtures()
    trees_by_floor[3][0]["children"][0]["area_code"] = "wrong"
    trees_by_floor[3][0]["children"][1]["area_code"] = "wrong"

    report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy on the workstation 3rd Floor?",
        floors,
        trees_by_floor,
        areas,
        occupancy_rows,
        mappings,
        CAPTURED_AT,
    )
    answer = format_live_occupancy_answer(
        report,
        "What is the current occupancy on the workstation 3rd Floor?",
    )

    assert report["availability"] == "partial"
    assert report["records"] == []
    assert report["summary"]["occupancy_percent"] is None
    assert report["data_quality"]["coverage"]["expected_area_count"] == 2
    assert report["data_quality"]["coverage"]["verified_reading_count"] == 0
    assert report["data_quality"]["coverage"]["unknown_area_count"] == 2
    assert "PARTIAL current occupancy for Workstations: 0 verified / 2 expected areas; 2 unknown." in answer
    assert "no complete occupancy total or percentage is reported" in answer.lower()


def test_current_occupancy_chat_uses_hierarchy_report(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    import app.api.routes.intelligence as intelligence_routes
    from app.api.routes.intelligence import router
    from app.database.session import get_db
    from app.dependencies.auth import get_current_user
    from app.intelligence.database import get_intelligence_db

    overview = {
        "scope": {"floors": [{"id": 3, "name": "3rd Floor"}]},
        "captured_at": CAPTURED_AT,
        "occupancy": {"areas": [], "captured_at": CAPTURED_AT},
        "energy": {},
    }
    report = {
        "source": "live processor LEAP /area/status",
        "captured_at": CAPTURED_AT,
        "selection": {"kind": "area", "area_ids": [11]},
        "summary": {"total_leaf_areas": 1, "occupied": 1},
        "data_quality": {"status": "available"},
        "records": [],
        "filters": {"floor_ids": [3]},
    }
    monkeypatch.setattr(
        intelligence_routes, "enforce_mutation_rate_limit", lambda *_args: None
    )
    monkeypatch.setattr(
        intelligence_routes, "resolve_chat_floor_id", lambda *_args, **_kwargs: 3
    )
    monkeypatch.setattr(
        intelligence_routes, "build_overview", lambda *_args, **_kwargs: overview
    )
    monkeypatch.setattr(
        intelligence_routes, "refresh_live_occupancy", lambda *_args: None
    )
    monkeypatch.setattr(
        intelligence_routes,
        "answer_from_evidence",
        lambda *_args: ("occupancy", "flat area answer", []),
    )
    monkeypatch.setattr(
        intelligence_routes,
        "build_live_occupancy_report",
        lambda *_args: report,
    )
    monkeypatch.setattr(
        intelligence_routes,
        "format_live_occupancy_answer",
        lambda *_args: "hierarchy answer",
    )
    monkeypatch.setattr(
        intelligence_routes, "build_structured_report", lambda *_args: None
    )
    monkeypatch.setattr(
        intelligence_routes, "_record_intelligence_interaction", lambda *_args: None
    )

    app = FastAPI()
    app.include_router(router, prefix="/intelligence")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=12)
    app.dependency_overrides[get_intelligence_db] = lambda: object()
    app.dependency_overrides[get_db] = lambda: None

    response = TestClient(app).post(
        "/intelligence/chat",
        json={"question": "What is the current Occupancy on the cabin 3rd Floor?"},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["answer"] == "hierarchy answer"
    assert payload["intent"] == "occupancy"
    assert payload["evidence"][0]["selection"]["area_ids"] == [11]


def test_chat_lists_verified_live_states_when_hierarchy_is_incomplete(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    import app.api.routes.intelligence as intelligence_routes
    from app.api.routes.intelligence import router
    from app.database.session import get_db
    from app.dependencies.auth import get_current_user
    from app.intelligence.database import get_intelligence_db

    floors, trees, areas, statuses, mappings = _fixtures()
    trees[3][0]["children"].append(
        {
            "area_code": 103,
            "processor_id": 7,
            "name": "Unmapped Room",
            "mapping_status": "unmapped",
            "children": [],
        }
    )
    question = "Which areas are unoccupied and occupied on the 3rd floor?"
    report = build_live_occupancy_hierarchy_report(
        question,
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )
    overview = {
        "scope": {"floors": floors},
        "captured_at": CAPTURED_AT,
        "occupancy": {"areas": statuses, "captured_at": CAPTURED_AT},
        "energy": {},
    }

    monkeypatch.setattr(
        intelligence_routes, "enforce_mutation_rate_limit", lambda *_args: None
    )
    monkeypatch.setattr(
        intelligence_routes, "resolve_chat_floor_id", lambda *_args, **_kwargs: 3
    )
    monkeypatch.setattr(
        intelligence_routes, "build_overview", lambda *_args, **_kwargs: overview
    )
    monkeypatch.setattr(
        intelligence_routes, "refresh_live_occupancy", lambda *_args: None
    )
    monkeypatch.setattr(
        intelligence_routes, "answer_from_evidence", lambda *_args: ("occupancy", "", [])
    )
    monkeypatch.setattr(
        intelligence_routes, "build_live_occupancy_report", lambda *_args: report
    )

    app = FastAPI()
    app.include_router(router, prefix="/intelligence")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=12)
    app.dependency_overrides[get_intelligence_db] = lambda: object()
    app.dependency_overrides[get_db] = lambda: None

    response = TestClient(app).post(
        "/intelligence/chat",
        json={"question": question},
    )

    assert response.status_code == 200
    payload = response.json()
    assert "Workstation 101 (3rd Floor): occupied" in payload["answer"]
    assert "Workstation 102 (3rd Floor): unoccupied" in payload["answer"]
    assert "hierarchy is incomplete" in payload["answer"].lower()
    assert payload["report"]["availability"] == "partial"
    assert payload["evidence"][0]["data_quality"]["issues"]["unmapped_tree_leaves"] == 1


def test_parent_and_individual_queries_resolve_to_leaf_descendants():
    floors, trees, areas, statuses, mappings = _fixtures()
    floor_report = build_live_occupancy_hierarchy_report(
        "How many areas are occupied on the 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        [],
        CAPTURED_AT,
    )
    parent_report = build_live_occupancy_hierarchy_report(
        "What is current occupancy on the workstation 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        [],
        CAPTURED_AT,
    )
    leaf_report = build_live_occupancy_hierarchy_report(
        "What is current occupancy in Workstation 101 on the 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        [],
        CAPTURED_AT,
    )

    assert floor_report["selection"]["kind"] == "floor"
    assert len(floor_report["records"]) == 2
    assert parent_report["selection"]["kind"] == "area"
    assert len(parent_report["records"]) == 2
    assert leaf_report["selection"]["name"] == "Workstation 101"
    assert [record["area_id"] for record in leaf_report["records"]] == [11]


def test_which_areas_lists_occupied_and_unoccupied_leaf_areas():
    floors, trees, areas, statuses, mappings = _fixtures()
    floors[0]["name"] = "2nd Floor"
    question = "Which areas are unoccupied and occupied on the 2nd floor?"
    report = build_live_occupancy_hierarchy_report(
        question,
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    answer = format_live_occupancy_answer(report, question)

    assert "Workstation 101 (2nd Floor): occupied" in answer
    assert "Workstation 102 (2nd Floor): unoccupied" in answer
    assert "Matching live areas:" in answer


def test_current_occupancy_answer_supports_floor_breakdown_and_percentage():
    report = {
        "availability": "available",
        "captured_at": CAPTURED_AT,
        "selection": {},
        "filters": {"comparison": False},
        "summary": {
            "occupied": 3,
            "unoccupied": 1,
            "unknown": 0,
            "offline": 0,
            "no_reading": 0,
            "total_leaf_areas": 4,
            "occupancy_percent": 75.0,
        },
        "floors": [
            {
                "floor_name": "Ground Floor",
                "summary": {
                    "occupied": 1,
                    "unoccupied": 1,
                    "unknown": 0,
                    "offline": 0,
                    "no_reading": 0,
                    "total_leaf_areas": 2,
                    "occupancy_percent": 50.0,
                },
                "data_quality": {"status": "available"},
            },
            {
                "floor_name": "1st Floor",
                "summary": {
                    "occupied": 2,
                    "unoccupied": 0,
                    "unknown": 0,
                    "offline": 0,
                    "no_reading": 0,
                    "total_leaf_areas": 2,
                    "occupancy_percent": 100.0,
                },
                "data_quality": {"status": "available"},
            },
        ],
    }

    by_floor = format_live_occupancy_answer(report, "Show occupancy by floor right now")
    percentage = format_live_occupancy_answer(
        report, "What is the current occupancy percentage for the whole building?"
    )

    assert "Ground Floor: 1 occupied, 1 unoccupied" in by_floor
    assert "1st Floor: 2 occupied, 0 unoccupied" in by_floor
    assert "Occupancy is 75.0% of areas with valid readings (denominator: 4 areas)." in percentage


def test_whole_building_percentage_is_not_misclassified_as_an_area_request():
    floors, trees, areas, statuses, mappings = _fixtures()

    report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy percentage for the whole building?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    assert report["availability"] == "available"
    assert report["selection"]["not_found"] is False
    assert report["summary"]["occupancy_percent"] == 50.0


def test_occupancy_list_discloses_absent_state_with_incomplete_hierarchy():
    question = "Which areas are unoccupied and occupied on the 2nd floor?"
    report = {
        "availability": "unavailable",
        "selection": {"kind": "floor", "floor_ids": [2], "area_ids": []},
        "records": [
            {"area_name": "Washroom A", "floor_name": "2nd floor", "status": "unoccupied"},
            {"area_name": "Washroom B", "floor_name": "2nd floor", "status": "unoccupied"},
        ],
        "data_quality": {
            "status": "insufficient_hierarchy",
            "note": "The live LEAP hierarchy is incomplete. No aggregate total is reported.",
        },
    }

    answer = format_live_occupancy_answer(report, question)

    assert "Washroom A (2nd floor): unoccupied" in answer
    assert "Washroom B (2nd floor): unoccupied" in answer
    assert (
        "No verified occupied areas were found in the resolved portion "
        "of this live scope."
    ) in answer
    assert "hierarchy is incomplete" in answer


def test_cabin_group_query_on_3rd_floor_resolves_to_cabin_leaf_areas():
    floors, trees, areas, statuses, mappings = _fixtures()
    trees[3][0]["name"] = "Cabins"
    trees[3][0]["children"][0]["name"] = "Cabin 101"
    trees[3][0]["children"][1]["name"] = "Cabin 102"
    areas[0]["name"] = "Cabins"
    areas[1]["name"] = "Cabin 101"
    areas[2]["name"] = "Cabin 102"
    mappings[:] = [{"name": "CABIN", "area_id": 10, "floor_id": 3}]

    report = build_live_occupancy_hierarchy_report(
        "What is the current Occupancy on the cabin 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    assert report["availability"] == "available"
    assert report["selection"]["kind"] == "area_group"
    assert report["selection"]["name"] == "CABIN"
    assert report["selection"]["area_ids"] == [11, 12]
    assert report["summary"]["total_leaf_areas"] == 2
    assert report["summary"]["occupied"] == 1
    assert report["summary"]["unoccupied"] == 1
    assert report["data_quality"]["coverage"] == {
        "basis": "discovered live hierarchy leaf areas",
        "expected_area_count": 2,
        "verified_reading_count": 2,
        "unknown_area_count": 0,
    }
    assert "2 unique leaf areas" in format_live_occupancy_answer(report)

    uppercase_report = build_live_occupancy_hierarchy_report(
        "What is the current Occupancy on the CABIN 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )
    assert uppercase_report["selection"]["area_ids"] == report["selection"]["area_ids"]


def test_current_occupancy_group_shows_verified_states_when_hierarchy_is_incomplete():
    floors, trees, areas, statuses, mappings = _fixtures()
    trees[3][0]["name"] = "Cabins"
    trees[3][0]["children"][0]["name"] = "Cabin 101"
    trees[3][0]["children"][1]["name"] = "Cabin 102"
    trees[3][0]["children"].append(
        {
            "area_code": 103,
            "processor_id": 7,
            "name": "Unmapped Cabin",
            "mapping_status": "unmapped",
            "children": [],
        }
    )
    areas[0]["name"] = "Cabins"
    areas[1]["name"] = "Cabin 101"
    areas[2]["name"] = "Cabin 102"
    mappings[:] = [{"name": "CABIN", "area_id": 10, "floor_id": 3}]
    question = "What is the current occupancy on the cabin 3rd Floor?"

    report = build_live_occupancy_hierarchy_report(
        question,
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )
    answer = format_live_occupancy_answer(report, question)

    assert report["availability"] == "partial"
    assert "Cabin 101 (3rd Floor): occupied" in answer
    assert "Cabin 102 (3rd Floor): unoccupied" in answer
    assert "unmapped_tree_leaves" in report["data_quality"]["issues"]
    assert report["data_quality"]["coverage"]["expected_area_count"] == 3
    assert report["data_quality"]["coverage"]["verified_reading_count"] == 2
    assert report["data_quality"]["coverage"]["unknown_area_count"] == 1
    assert "No aggregate total is reported." in answer


def test_missing_leaf_mapping_suppresses_aggregate_total():
    floors, trees, areas, statuses, mappings = _fixtures()
    trees[3][0]["children"].append(
        {
            "area_code": 103,
            "processor_id": 7,
            "name": "Unmapped Room",
            "mapping_status": "unmapped",
            "children": [],
        }
    )

    report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy on the 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    assert report["availability"] == "partial"
    assert report["summary"]["total_leaf_areas"] is None
    assert report["data_quality"]["issues"]["unmapped_tree_leaves"] == 1
    assert "No aggregate total is reported" in report["data_quality"]["note"]
    assert report["data_quality"]["coverage"] == {
        "basis": "discovered live hierarchy leaf areas",
        "expected_area_count": 3,
        "verified_reading_count": 2,
        "unknown_area_count": 1,
    }


def test_incomplete_live_hierarchy_lists_verified_occupancy_states_with_warning():
    floors, trees, areas, statuses, mappings = _fixtures()
    trees[3][0]["children"].append(
        {
            "area_code": 103,
            "processor_id": 7,
            "name": "Unmapped Room",
            "mapping_status": "unmapped",
            "children": [],
        }
    )
    question = "Which areas are unoccupied and occupied on the 3rd floor?"

    report = build_live_occupancy_hierarchy_report(
        question,
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )
    answer = format_live_occupancy_answer(report, question)

    assert report["availability"] == "partial"
    assert "Workstation 101 (3rd Floor): occupied" in answer
    assert "Workstation 102 (3rd Floor): unoccupied" in answer
    assert "PARTIAL: 2 verified / 3 expected; 1 unknown." in answer
    assert "hierarchy is incomplete" in answer.lower()
    assert "no aggregate total" in answer.lower()


def test_area_identity_mismatch_suppresses_occupancy_total():
    floors, trees, areas, statuses, mappings = _fixtures()
    trees[3][0]["children"][0]["processor_id"] = 99

    report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy on the 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    assert report["availability"] == "partial"
    assert report["summary"]["occupied"] is None
    assert report["data_quality"]["issues"]["area_identity_mismatches"] == 1
    assert report["data_quality"]["coverage"]["verified_reading_count"] == 1
    assert report["data_quality"]["coverage"]["unknown_area_count"] == 1


def test_leap_terminal_nodes_remain_authoritative_when_database_leaf_flags_are_false():
    floors, trees, areas, statuses, mappings = _fixtures()
    areas[1]["is_leaf"] = False
    areas[2]["is_leaf"] = False

    report = build_live_occupancy_hierarchy_report(
        "Which areas are unoccupied and occupied on the 2nd floor?",
        [{**floors[0], "name": "2nd Floor"}],
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    answer = format_live_occupancy_answer(
        report,
        "Which areas are unoccupied and occupied on the 2nd floor?",
    )
    assert report["availability"] == "available"
    assert report["summary"]["occupied"] == 1
    assert report["summary"]["unoccupied"] == 1
    assert "Workstation 101 (2nd Floor): occupied" in answer
    assert "Workstation 102 (2nd Floor): unoccupied" in answer


def test_unknown_offline_and_no_reading_remain_distinct():
    floors, trees, areas, statuses, mappings = _fixtures()
    statuses[0]["status"] = "offline"
    statuses[1]["status"] = "no_reading"

    report = build_live_occupancy_hierarchy_report(
        "What is the current occupancy on the 3rd Floor?",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    assert report["availability"] == "partial"
    assert report["summary"]["occupancy_percent"] is None
    assert report["data_quality"]["coverage"]["verified_reading_count"] == 0
    assert report["data_quality"]["coverage"]["unknown_area_count"] == 2


def test_lobby_missing_live_status_is_unknown_and_four_of_five_readings_are_partial():
    floors, trees, areas, statuses, mappings = _fixtures()
    floors[0]["name"] = "2nd Floor"
    areas.extend(
        [
            {"id": 13, "floor_id": 3, "processor_id": 7, "code": "103", "name": "Washroom 103", "is_leaf": True},
            {"id": 14, "floor_id": 3, "processor_id": 7, "code": "104", "name": "Washroom 104", "is_leaf": True},
            {"id": 15, "floor_id": 3, "processor_id": 7, "code": "105", "name": "Lobby", "is_leaf": True},
        ]
    )
    trees[3][0]["children"].extend(
        [
            {"area_id": 13, "area_code": 103, "processor_id": 7, "name": "Washroom 103", "children": []},
            {"area_id": 14, "area_code": 104, "processor_id": 7, "name": "Washroom 104", "children": []},
            {"area_id": 15, "area_code": 105, "processor_id": 7, "name": "Lobby", "children": []},
        ]
    )
    statuses.extend(
        [
            {"area_id": 13, "floor_id": 3, "status": "occupied"},
            {"area_id": 14, "floor_id": 3, "status": "unoccupied"},
        ]
    )
    question = "Which areas are unoccupied and occupied on the 2nd floor?"

    report = build_live_occupancy_hierarchy_report(
        question, floors, trees, areas, statuses, mappings, CAPTURED_AT
    )
    answer = format_live_occupancy_answer(report, question)

    assert report["availability"] == "partial"
    assert report["data_quality"]["coverage"]["expected_area_count"] == 5
    assert report["data_quality"]["coverage"]["verified_reading_count"] == 4
    assert report["data_quality"]["coverage"]["unknown_area_count"] == 1
    assert report["summary"]["occupancy_percent"] is None
    assert "PARTIAL: 4 verified / 5 expected; 1 unknown." in answer
    assert "Lobby (2nd Floor): no reading" in answer
    assert "No aggregate total is reported." in answer


def test_live_refresh_preserves_unknown_and_offline_without_snapshot_fallback(monkeypatch):
    import app.crud.floor as floor_crud

    overview = {
        "scope": {"floors": [{"id": 3, "name": "3rd Floor"}]},
        "occupancy": {
            "areas": [
                {"area_id": 11, "area_name": "Unknown", "floor_id": 3, "floor_name": "3rd Floor"},
                {"area_id": 12, "area_name": "Offline", "floor_id": 3, "floor_name": "3rd Floor"},
                {"area_id": 13, "area_name": "No reading", "floor_id": 3, "floor_name": "3rd Floor"},
            ]
        },
    }

    monkeypatch.setattr(
        floor_crud,
        "get_area_occupancy_status_by_floor",
        lambda *_args, **_kwargs: {
            "status": "success",
            "areas": [
                {"id": 11, "name": "Unknown", "occupancy_status": "Unknown", "processor_reachable": True},
                {"id": 12, "name": "Offline", "occupancy_status": None, "processor_reachable": False},
                {"id": 13, "name": "No reading", "occupancy_status": None, "processor_reachable": True},
            ],
        },
    )

    refresh_live_occupancy(None, overview)

    assert {
        area["area_id"]: area["status"]
        for area in overview["occupancy"]["areas"]
    } == {11: "unknown", 12: "offline", 13: "no_reading"}


def test_floor_comparison_uses_only_named_authorized_floors():
    floors, trees, areas, statuses, mappings = _fixtures()
    second_floor = {"id": 4, "name": "4th Floor"}
    floors.append(second_floor)
    trees[4] = [
        {
            "area_id": 20,
            "area_code": 200,
            "processor_id": 8,
            "name": "Office",
            "children": [
                {
                    "area_id": 21,
                    "area_code": 201,
                    "processor_id": 8,
                    "name": "Office 201",
                    "children": [],
                }
            ],
        }
    ]
    areas.extend(
        [
            {
                "id": 20,
                "floor_id": 4,
                "processor_id": 8,
                "code": "200",
                "name": "Office",
                "is_leaf": False,
            },
            {
                "id": 21,
                "floor_id": 4,
                "processor_id": 8,
                "code": "201",
                "name": "Office 201",
                "is_leaf": True,
            },
        ]
    )
    statuses.append(
        {
            "area_id": 21,
            "floor_id": 4,
            "status": "occupied",
            "last_reading_freshness": "fresh",
        }
    )

    report = build_live_occupancy_hierarchy_report(
        "Compare current occupancy between 3rd Floor and 4th Floor",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    assert report["filters"]["floor_ids"] == [3, 4]
    assert len(report["floors"]) == 2
    assert [item["summary"]["total_leaf_areas"] for item in report["floors"]] == [2, 1]


def test_floor_comparison_does_not_return_a_partial_answer_for_unresolved_floor():
    floors, trees, areas, statuses, mappings = _fixtures()
    report = build_live_occupancy_hierarchy_report(
        "Compare current occupancy between 3rd Floor and 4th Floor",
        floors,
        trees,
        areas,
        statuses,
        mappings,
        CAPTURED_AT,
    )

    assert report["availability"] == "unavailable"
    assert report["summary"]["total_leaf_areas"] is None
    assert report["data_quality"]["issues"]["comparison_floor_not_resolved"] == 1


def test_historical_event_durations_are_clipped_to_intraday_query_bounds():
    start = datetime(2026, 3, 18, 9, 0)
    end = datetime(2026, 3, 18, 17, 0)
    starts_before = SimpleNamespace(
        event_time=datetime(2026, 3, 18, 8, 30),
        timespan=3600,
    )
    ends_after = SimpleNamespace(
        event_time=datetime(2026, 3, 18, 16, 30),
        timespan=3600,
    )

    assert _clipped_occupancy_interval_seconds(starts_before, start, end) == 1800
    assert _clipped_occupancy_interval_seconds(ends_after, start, end) == 1800
