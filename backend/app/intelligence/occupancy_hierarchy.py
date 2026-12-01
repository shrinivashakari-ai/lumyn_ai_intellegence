from __future__ import annotations

import re
from collections import Counter
from typing import Any


_STATUS_VALUES = ("occupied", "unoccupied", "unknown", "offline", "stale", "no_reading")
_GENERIC_WORDS = {
    "a",
    "all",
    "an",
    "are",
    "area",
    "areas",
    "at",
    "building",
    "by",
    "count",
    "currently",
    "current",
    "each",
    "every",
    "for",
    "floor",
    "floors",
    "had",
    "have",
    "how",
    "in",
    "is",
    "live",
    "many",
    "me",
    "no",
    "number",
    "now",
    "of",
    "occupancy",
    "on",
    "occupied",
    "percentage",
    "percent",
    "unoccupied",
    "unknown",
    "offline",
    "stale",
    "reading",
    "please",
    "right",
    "room",
    "rooms",
    "show",
    "space",
    "spaces",
    "status",
    "the",
    "there",
    "total",
    "was",
    "were",
    "what",
    "which",
    "whole",
    "entire",
}
_QUERY_FILLER_WORDS = _GENERIC_WORDS - {"room", "rooms", "space", "spaces"}
_CAPACITY_QUALIFIER = re.compile(
    r"\b\d+\s*(?:pax|people|persons?|seats?|seaters?|occupants?)\b"
)


def _words(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.casefold()).strip()


def _contains_phrase(question_words: str, phrase: str) -> bool:
    normalized = _words(phrase)
    return bool(normalized and f" {normalized} " in f" {question_words} ")


def _normalize_area_id(value: Any) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _summary(records: list[dict[str, Any]], complete: bool) -> dict[str, Any]:
    if not complete:
        return {
            "total_leaf_areas": None,
            **{status: None for status in _STATUS_VALUES},
            "stale_last_readings": None,
            "occupancy_percent": None,
        }

    counts = Counter(
        record["status"]
        for record in records
        if record.get("status") in _STATUS_VALUES
    )
    known = counts["occupied"] + counts["unoccupied"]
    return {
        "total_leaf_areas": len(records),
        **{status: counts[status] for status in _STATUS_VALUES},
        "stale_last_readings": sum(
            record.get("last_reading_freshness") == "stale" for record in records
        ),
        "occupancy_percent": (
            round(100 * counts["occupied"] / known, 1) if known else None
        ),
    }


def _build_floor_tree(
    nodes: list[dict[str, Any]],
    floor_id: int,
    floor_name: str,
    areas_by_id: dict[int, dict[str, Any]],
    occupancy_by_id: dict[int, dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], set[int], dict[str, int]]:
    issues: Counter[str] = Counter()
    leaf_ids_seen: set[int] = set()
    named_nodes: list[dict[str, Any]] = []

    def visit(raw: dict[str, Any], parent_path: tuple[str, ...]) -> dict[str, Any]:
        name = str(raw.get("name") or "").strip()
        path = parent_path + ((name,) if name else ())
        children_raw = raw.get("children")
        children = (
            [visit(child, path) for child in children_raw if isinstance(child, dict)]
            if isinstance(children_raw, list)
            else []
        )
        area_id = _normalize_area_id(raw.get("area_id"))
        area = areas_by_id.get(area_id) if area_id is not None else None
        area_code = raw.get("area_code")
        processor_id = _normalize_area_id(raw.get("processor_id"))
        valid_mapping = True

        if not children:
            if area_id is None or raw.get("mapping_status"):
                issues["unmapped_tree_leaves"] += 1
                valid_mapping = False
            elif area is None:
                issues["unknown_area_ids"] += 1
                valid_mapping = False
            elif (
                area.get("floor_id") != floor_id
                or area_code is None
                or str(area.get("code")) != str(area_code)
                or processor_id is None
                or area.get("processor_id") != processor_id
            ):
                issues["area_identity_mismatches"] += 1
                valid_mapping = False
            if valid_mapping and area_id is not None:
                if area_id in leaf_ids_seen:
                    issues["duplicate_tree_leaf_ids"] += 1
                leaf_ids = {area_id}
                leaf_ids_seen.add(area_id)
            else:
                leaf_ids = set()
        else:
            leaf_ids = set().union(
                *(child["leaf_ids"] for child in children)
            )
            if area_id is not None:
                if area is None:
                    issues["unknown_area_ids"] += 1
                    valid_mapping = False
                elif (
                    area.get("floor_id") != floor_id
                    or area_code is None
                    or str(area.get("code")) != str(area_code)
                    or processor_id is None
                    or processor_id != area.get("processor_id")
                ):
                    issues["area_identity_mismatches"] += 1
                    valid_mapping = False
                elif area.get("is_leaf") is True:
                    issues["leaf_flag_mismatches"] += 1
                    valid_mapping = False

        node = {
            "area_id": area_id,
            "area_code": str(area_code) if area_code is not None else None,
            "name": (name or f"Area {area_id}") if area_id is not None else name,
            "path": " > ".join(path),
            "processor_id": processor_id,
            "leaf_ids": leaf_ids,
            "children": children,
            "complete": valid_mapping and all(child["complete"] for child in children),
            "is_leaf": not children,
        }
        if name:
            named_nodes.append(node)
        return node

    tree = [visit(node, ()) for node in nodes if isinstance(node, dict)]
    expected_leaf_ids = {
        area_id
        for area_id, area in areas_by_id.items()
        if area.get("floor_id") == floor_id and area.get("is_leaf") is True
    }
    missing_leaf_ids = expected_leaf_ids - leaf_ids_seen
    if missing_leaf_ids:
        issues["database_leaves_missing_from_tree"] = len(missing_leaf_ids)

    leaves = [
        {
            "status": "no_reading",
            "observed_at": None,
            "processor_reachable": False,
            "last_known_status": None,
            "last_reading_observed_at": None,
            "last_reading_freshness": "unknown",
            **occupancy_by_id.get(area_id, {}),
            "area_id": area_id,
            "floor_id": floor_id,
            "floor_name": floor_name,
            "area_name": areas_by_id[area_id].get("name") or f"Area {area_id}",
            "area_code": areas_by_id[area_id].get("code"),
            "path": next(
                (
                    node["path"]
                    for node in named_nodes
                    if node["is_leaf"] and node["area_id"] == area_id
                ),
                areas_by_id[area_id].get("name") or f"Area {area_id}",
            ),
        }
        for area_id in sorted(leaf_ids_seen)
    ]
    return tree, leaves, leaf_ids_seen, dict(issues)


def _tree_record(
    node: dict[str, Any],
    selected_ids: set[int],
    records_by_id: dict[int, dict[str, Any]],
    floor_complete: bool,
) -> dict[str, Any] | None:
    descendant_ids = node["leaf_ids"] & selected_ids
    if not descendant_ids:
        return None
    children = [
        record
        for child in node["children"]
        if (record := _tree_record(child, selected_ids, records_by_id, floor_complete))
        is not None
    ]
    is_leaf = node["is_leaf"] and node["area_id"] in selected_ids
    if is_leaf:
        return dict(records_by_id[node["area_id"]])
    descendant_records = [
        records_by_id[area_id]
        for area_id in sorted(descendant_ids)
        if area_id in records_by_id
    ]
    complete = floor_complete and node["complete"]
    return {
        "area_id": node["area_id"],
        "area_name": node["name"] or "Area group",
        "area_code": node["area_code"],
        "path": node["path"],
        "is_group": True,
        "summary": _summary(descendant_records, complete),
        "children": children,
        "data_quality": {
            "status": "available" if complete else "insufficient_hierarchy",
        },
    }


def _select_floors(
    question_words: str,
    floors: list[dict[str, Any]],
    comparison: bool,
) -> list[dict[str, Any]]:
    mentioned = [
        floor
        for floor in floors
        if _contains_phrase(question_words, str(floor.get("name") or ""))
    ]
    if comparison and len(mentioned) >= 2:
        return mentioned
    if len(mentioned) == 1 and not comparison:
        return mentioned
    return floors


def _unmatched_area_request(question_words: str, floors: list[dict[str, Any]]) -> bool:
    words = set(question_words.split())
    for floor in floors:
        words.difference_update(_words(str(floor.get("name") or "")).split())
    return bool(words - _GENERIC_WORDS - {"compare", "between", "and", "versus", "vs"})


def build_live_occupancy_hierarchy_report(
    question: str,
    floors: list[dict[str, Any]],
    trees_by_floor: dict[int, list[dict[str, Any]]],
    areas: list[dict[str, Any]],
    occupancy_rows: list[dict[str, Any]],
    group_mappings: list[dict[str, Any]],
    captured_at: str,
) -> dict[str, Any]:
    question_words = _words(question)
    comparison = bool(re.search(r"\b(?:compare|comparison|versus|vs)\b", question_words))
    selected_floors = _select_floors(question_words, floors, comparison)
    requested_ordinal_floors = set(
        re.findall(r"\b\d+(?:st|nd|rd|th)\s+floors?\b", question_words)
    )
    matched_ordinal_floors = {
        _words(str(floor.get("name") or ""))
        for floor in selected_floors
        if re.search(
            r"\b\d+(?:st|nd|rd|th)\s+floor\b",
            _words(str(floor.get("name") or "")),
        )
        and _contains_phrase(question_words, str(floor.get("name") or ""))
    }
    comparison_scope_incomplete = (
        comparison
        and len(requested_ordinal_floors) > len(matched_ordinal_floors)
    )
    selected_floor_ids = {int(floor["id"]) for floor in selected_floors}
    areas_by_id = {
        int(area["id"]): area
        for area in areas
        if area.get("id") is not None and int(area.get("floor_id") or -1) in selected_floor_ids
    }
    occupancy_by_id = {
        int(record["area_id"]): record
        for record in occupancy_rows
        if record.get("area_id") is not None
        and int(record.get("floor_id") or -1) in selected_floor_ids
    }

    trees: dict[int, list[dict[str, Any]]] = {}
    leaves_by_floor: dict[int, list[dict[str, Any]]] = {}
    leaf_ids_by_floor: dict[int, set[int]] = {}
    issues_by_floor: dict[int, dict[str, int]] = {}
    expected_leaf_count_by_floor: dict[int, int | None] = {}
    area_leaf_ids: dict[int, set[int]] = {}
    for floor in selected_floors:
        floor_id = int(floor["id"])
        tree, leaves, leaf_ids, issues = _build_floor_tree(
            trees_by_floor.get(floor_id) or [],
            floor_id,
            str(floor.get("name") or f"Floor {floor_id}"),
            areas_by_id,
            occupancy_by_id,
        )
        trees[floor_id] = tree
        leaves_by_floor[floor_id] = leaves
        leaf_ids_by_floor[floor_id] = leaf_ids
        issues_by_floor[floor_id] = issues
        expected_leaf_count_by_floor[floor_id] = (
            _live_tree_leaf_count(tree) if trees_by_floor.get(floor_id) else None
        )
        for area_id, area_leaves in (
            (node["area_id"], node["leaf_ids"])
            for node in _flatten_tree(tree)
            if node["area_id"] is not None
        ):
            area_leaf_ids[area_id] = set(area_leaves)
        if not trees_by_floor.get(floor_id):
            issues_by_floor[floor_id]["missing_live_hierarchy"] = 1

    all_leaf_ids = (
        set().union(*leaf_ids_by_floor.values()) if leaf_ids_by_floor else set()
    )
    duplicate_area_ids = {
        area_id
        for area_id in all_leaf_ids
        if sum(area_id in leaf_ids for leaf_ids in leaf_ids_by_floor.values()) > 1
    }
    if duplicate_area_ids:
        for floor_id in issues_by_floor:
            issues_by_floor[floor_id]["leaf_ids_shared_across_floors"] = len(
                duplicate_area_ids
            )

    all_issue_counts: Counter[str] = Counter()
    for issues in issues_by_floor.values():
        all_issue_counts.update(issues)
    hierarchy_complete = bool(selected_floors) and not any(all_issue_counts.values())
    hierarchy_complete = hierarchy_complete and not comparison_scope_incomplete
    if comparison_scope_incomplete:
        all_issue_counts["comparison_floor_not_resolved"] += 1

    matching_groups: dict[str, set[int]] = {}
    for mapping in group_mappings:
        group_name = str(mapping.get("name") or "").strip()
        area_id = _normalize_area_id(mapping.get("area_id"))
        floor_id = _normalize_area_id(mapping.get("floor_id"))
        if (
            group_name
            and area_id is not None
            and floor_id in selected_floor_ids
            and _matches_group(
                question_words,
                group_name,
                [str(floor.get("name") or "") for floor in selected_floors],
            )
        ):
            matching_groups.setdefault(group_name, set()).update(
                area_leaf_ids.get(area_id, set())
            )

    matching_nodes: list[dict[str, Any]] = []
    for floor_id, tree in trees.items():
        floor_name = next(
            (
                str(floor.get("name") or "")
                for floor in selected_floors
                if int(floor["id"]) == floor_id
            ),
            "",
        )
        floor_words = set(_words(floor_name).split())
        for node in _flatten_tree(tree):
            area_name = " ".join(
                word
                for word in _words(str(node["name"] or "")).split()
                if word not in floor_words
            )
            if (
                node["name"]
                and _words(node["name"]) != _words(floor_name)
                and _matches_group(
                    question_words,
                    area_name,
                    [str(floor.get("name") or "") for floor in selected_floors],
                )
            ):
                matching_nodes.append({**node, "_floor_id": floor_id})

    selected_ids: set[int] = set()
    selection_name = None
    selection_kind = "floor"
    group_mapping_unresolved = False
    exact_leaf_nodes = [
        node
        for node in matching_nodes
        if node["is_leaf"]
        and _contains_phrase(question_words, str(node.get("name") or ""))
    ]
    coverage_nodes = matching_nodes
    if exact_leaf_nodes:
        selection_kind = "area"
        selection_name = ", ".join(
            sorted({node["name"] for node in exact_leaf_nodes})
        )
        selected_ids = set().union(*(node["leaf_ids"] for node in exact_leaf_nodes))
        coverage_nodes = exact_leaf_nodes
    elif matching_groups:
        selection_kind = "area_group"
        selection_name = ", ".join(sorted(matching_groups))
        selected_ids = set().union(*matching_groups.values())
        if not selected_ids and matching_nodes:
                group_mapping_unresolved = True
                selected_ids = set().union(
                    *(node["leaf_ids"] for node in matching_nodes)
                )
    elif matching_nodes:
        selection_kind = "area"
        exact_nodes = [
            node
            for node in matching_nodes
            if _contains_phrase(question_words, node["name"])
        ]
        candidates = exact_nodes or matching_nodes
        if exact_nodes:
            longest_name = max(len(_words(node["name"])) for node in exact_nodes)
            candidates = [
                node
                for node in exact_nodes
                if len(_words(node["name"])) == longest_name
            ]
        else:
            candidates = matching_nodes
        selection_name = ", ".join(sorted({node["name"] for node in candidates}))
        selected_ids = set().union(*(node["leaf_ids"] for node in candidates))
    else:
        unmatched_request = _unmatched_area_request(question_words, selected_floors)
        if comparison or not unmatched_request:
            selected_ids = set().union(*leaf_ids_by_floor.values()) if leaf_ids_by_floor else set()

    selected_ids &= set().union(*leaf_ids_by_floor.values()) if leaf_ids_by_floor else set()
    selection_missing = not selected_ids
    records_by_id = {
        record["area_id"]: record
        for floor_records in leaves_by_floor.values()
        for record in floor_records
    }
    selected_records = [
        records_by_id[area_id]
        for area_id in sorted(selected_ids)
        if area_id in records_by_id
    ]

    floor_reports = []
    for floor in selected_floors:
        floor_id = int(floor["id"])
        floor_leaf_ids = leaf_ids_by_floor.get(floor_id, set()) & selected_ids
        floor_records = [
            records_by_id[area_id]
            for area_id in sorted(floor_leaf_ids)
            if area_id in records_by_id
        ]
        floor_complete = not any(issues_by_floor.get(floor_id, {}).values())
        expected_leaf_count = expected_leaf_count_by_floor.get(floor_id)
        floor_verified_count = sum(
            record.get("status") in {"occupied", "unoccupied"}
            for record in floor_records
        )
        floor_unknown_count = (
            max(expected_leaf_count - floor_verified_count, 0)
            if expected_leaf_count is not None
            else None
        )
        floor_has_complete_readings = (
            floor_complete
            and expected_leaf_count is not None
            and expected_leaf_count == len(floor_records)
            and floor_unknown_count == 0
        )
        records_by_id_for_floor = {
            record["area_id"]: record for record in leaves_by_floor.get(floor_id, [])
        }
        tree_records = [
            record
            for node in trees.get(floor_id, [])
            if (record := _tree_record(
                node,
                selected_ids,
                records_by_id_for_floor,
                floor_complete and not group_mapping_unresolved,
            ))
            is not None
        ]
        floor_reports.append(
            {
                "floor_id": floor_id,
                "floor_name": floor.get("name"),
                "summary": _summary(floor_records, floor_has_complete_readings),
                "records": tree_records,
                "data_quality": {
                    "status": "available" if floor_complete else "insufficient_hierarchy",
                    "issues": issues_by_floor.get(floor_id, {}),
                    "coverage": {
                        "basis": "discovered live hierarchy leaf areas",
                        "expected_area_count": expected_leaf_count,
                        "verified_reading_count": floor_verified_count,
                        "unknown_area_count": floor_unknown_count,
                    },
                },
            }
        )

    coverage_expected_count = (
        sum(expected_leaf_count_by_floor.values())
        if selection_kind == "floor"
        and selected_floors
        and all(value is not None for value in expected_leaf_count_by_floor.values())
        else len(_live_tree_leaf_keys(coverage_nodes))
        if selection_kind in {"area", "area_group"} and coverage_nodes
        else None
    )
    coverage_verified_count = sum(
        record.get("status") in {"occupied", "unoccupied"}
        for record in selected_records
    )
    coverage_unknown_count = (
        max(coverage_expected_count - coverage_verified_count, 0)
        if coverage_expected_count is not None
        else None
    )
    coverage = {
        "basis": "discovered live hierarchy leaf areas",
        "expected_area_count": coverage_expected_count,
        "verified_reading_count": coverage_verified_count,
        "unknown_area_count": coverage_unknown_count,
    }

    if (
        not selected_floors
        or (selection_missing and not group_mapping_unresolved)
        or comparison_scope_incomplete
    ):
        availability = "unavailable"
    elif group_mapping_unresolved:
        availability = "partial"
    elif (
        coverage_expected_count is not None
        and coverage_expected_count > 0
        and (
            not hierarchy_complete
            or coverage_unknown_count != 0
        )
    ):
        availability = "partial"
    elif not hierarchy_complete:
        availability = (
            "partial"
            if coverage_verified_count > 0
            else "unavailable"
        )
    elif coverage_verified_count < len(selected_records):
        availability = "partial"
    else:
        availability = "available"

    summary = _summary(selected_records, availability == "available")
    data_quality_issues = dict(all_issue_counts)
    if group_mapping_unresolved:
        data_quality_issues["area_group_mapping_unresolved"] = 1
    return {
        "module": "occupancy",
        "title": "Current occupancy",
        "source": "live processor LEAP /area/status and live LEAP area hierarchy",
        "sources": [
            "live processor LEAP /area/status",
            "live LEAP area tree mapped to authorized areas by area_id, area_code, and processor_id",
            "authorized area_groups and area_group_mappings",
        ],
        "captured_at": captured_at,
        "availability": availability,
        "selection": {
            "kind": selection_kind,
            "name": selection_name,
            "floor_ids": sorted(selected_floor_ids),
            "area_ids": sorted(selected_ids),
            "not_found": (
                selection_missing
                and not matching_groups
                and not matching_nodes
                and not comparison
                and bool(_unmatched_area_request(question_words, selected_floors))
            ),
        },
        "filters": {
            "floor_ids": sorted(selected_floor_ids),
            "comparison": comparison,
        },
        "summary": summary,
        "floors": floor_reports,
        "records": selected_records,
        "data_quality": {
            "status": (
                "partial"
                if group_mapping_unresolved
                else "available"
                if hierarchy_complete
                else "insufficient_hierarchy"
            ),
            "issues": data_quality_issues,
            "coverage": coverage,
            "note": (
                "The requested area-group mapping did not resolve to live hierarchy "
                "leaves. Only canonical authorized leaf IDs matched under the exact "
                "live tree folder are included; no aggregate total is reported."
                if group_mapping_unresolved
                else
                "Counts use unique, verified LEAP leaf areas only. Parent and child "
                "nodes are not counted as separate rooms."
                if hierarchy_complete
                else "The live LEAP hierarchy or requested comparison scope does not fully "
                "resolve to authorized leaf areas. "
                "No aggregate total is reported."
            ),
        },
    }


def _matches_group(
    question_words: str,
    group_name: str,
    floor_names: list[str] | None = None,
) -> bool:
    normalized_group = _words(group_name)
    if _contains_phrase(question_words, normalized_group):
        return True
    words = normalized_group.split()
    if words:
        last_word = words[-1]
        if last_word.endswith("ies") and len(last_word) > 4:
            singular_last_word = last_word[:-3] + "y"
        elif last_word.endswith("s") and len(last_word) > 3:
            singular_last_word = last_word[:-1]
        else:
            singular_last_word = None
        if singular_last_word:
            singular_phrase = " ".join(words[:-1] + [singular_last_word])
            if _contains_phrase(question_words, singular_phrase):
                return True
        else:
            plural_last_word = (
                last_word[:-1] + "ies"
                if last_word.endswith("y") and len(last_word) > 1
                else last_word + "s"
            )
            plural_phrase = " ".join(words[:-1] + [plural_last_word])
            if _contains_phrase(question_words, plural_phrase):
                return True
    for index, word in enumerate(words):
        if word.endswith("s") and len(word) > 3:
            singular = " ".join(
                words[:index] + [word[:-1]] + words[index + 1 :]
            )
            if _contains_phrase(question_words, singular):
                return True

    query_name = question_words
    for floor_name in sorted(floor_names or [], key=len, reverse=True):
        normalized_floor = _words(floor_name)
        if normalized_floor:
            query_name = re.sub(
                rf"\b{re.escape(normalized_floor)}\b",
                " ",
                query_name,
            )
    query_name = re.sub(r"\b\d+(?:st|nd|rd|th)?\s+floors?\b", " ", query_name)
    has_capacity_qualifier = bool(_CAPACITY_QUALIFIER.search(query_name))
    query_terms = [
        _singularize_name_word(word)
        for word in query_name.split()
        if word not in _QUERY_FILLER_WORDS
        and (has_capacity_qualifier or not word.isdigit())
        and not re.fullmatch(r"\d+(?:st|nd|rd|th)", word)
    ]
    group_name_for_match = (
        normalized_group
        if has_capacity_qualifier
        else _CAPACITY_QUALIFIER.sub(" ", normalized_group)
    )
    group_terms = [
        _singularize_name_word(word)
        for word in group_name_for_match.split()
    ]
    query_term_variants = [query_terms]
    if len(query_terms) > 1 and query_terms[-1] in {"room", "space"}:
        query_term_variants.append(query_terms[:-1])
    for query_variant in query_term_variants:
        if query_variant and len(query_variant) <= len(group_terms):
            for start in range(len(group_terms) - len(query_variant) + 1):
                if (
                    group_terms[start : start + len(query_variant)]
                    == query_variant
                ):
                    return True
    return False


def _singularize_name_word(word: str) -> str:
    if word.endswith("ies") and len(word) > 4:
        return word[:-3] + "y"
    if word.endswith("s") and not word.endswith("ss") and len(word) > 3:
        return word[:-1]
    return word


def _flatten_tree(nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    flattened = []
    for node in nodes:
        flattened.append(node)
        flattened.extend(_flatten_tree(node["children"]))
    return flattened


def _live_tree_leaf_count(nodes: list[dict[str, Any]]) -> int:
    return sum(
        not node["children"]
        for node in _flatten_tree(nodes)
    )


def _live_tree_leaf_keys(nodes: list[dict[str, Any]]) -> set[tuple[int, str]]:
    keys: set[tuple[int, str]] = set()

    def visit(node: dict[str, Any], floor_id: int) -> None:
        children = node.get("children") or []
        if children:
            for child in children:
                visit(child, floor_id)
            return
        area_id = _normalize_area_id(node.get("area_id"))
        identity = f"id:{area_id}" if area_id is not None else f'path:{node.get("path") or ""}'
        keys.add((floor_id, identity))

    for node in nodes:
        floor_id = _normalize_area_id(node.get("_floor_id"))
        if floor_id is not None:
            visit(node, floor_id)
    return keys


def _unresolved_selection_answer(report: dict[str, Any]) -> str | None:
    selection = report.get("selection") or {}
    name = selection.get("name")
    if not name or selection.get("kind") == "floor" or report.get("records"):
        return None

    selection_type = "group" if selection.get("kind") == "area_group" else "area"
    issues = (report.get("data_quality") or {}).get("issues") or {}
    issue_details = [
        f"{count} {label}"
        for key, label in (
            ("unknown_area_ids", "unknown area IDs"),
            ("unmapped_tree_leaves", "unmapped tree leaves"),
        )
        if (count := issues.get(key))
    ]
    quality_detail = (
        " Live hierarchy issues: " + "; ".join(issue_details) + "."
        if issue_details
        else ""
    )
    return (
        f'The requested live {selection_type} "{name}" was recognized, but no '
        "authorized leaf areas were resolved for it."
        f"{quality_detail} Current occupancy is unavailable because the live "
        "hierarchy is incomplete; no saved or historical fallback was used."
    )


def format_live_occupancy_answer(
    report: dict[str, Any],
    question: str = "",
) -> str:
    selection = report.get("selection") or {}
    selected_name = selection.get("name")
    label = f" for {selected_name}" if selected_name else ""
    floors = report.get("floors") or []
    normalized_question = question.casefold()

    def partial_floor_description(floor: dict[str, Any]) -> str:
        coverage = (
            (floor.get("data_quality") or {}).get("coverage")
            or {}
        )
        floor_name = floor.get("floor_name") or "Floor unavailable"
        if coverage.get("expected_area_count") is None:
            return f"{floor_name}: hierarchy unavailable"
        return (
            f'{floor_name}: PARTIAL '
            f'{coverage.get("verified_reading_count", 0)} verified / '
            f'{coverage["expected_area_count"]} expected; '
            f'{coverage.get("unknown_area_count", 0)} unknown'
        )

    if re.search(r"\b(?:which|list|names?)\b", normalized_question):
        requests_unoccupied = re.search(r"\bunoccupied\b", normalized_question) is not None
        requests_occupied = re.search(r"\boccupied\b", normalized_question) is not None
        requested_statuses = (
            {"occupied", "unoccupied"}
            if requests_unoccupied and requests_occupied
            else {"unoccupied"}
            if requests_unoccupied
            else {"occupied"}
            if requests_occupied
            else {"occupied", "unoccupied"}
        )
        if report.get("availability") == "unavailable" and selection.get("not_found"):
            return (
                f"No authorized area or group matching{label or ' the requested area'} "
                "was found in the verified live LEAP hierarchy."
            )
        records = [
            record
            for record in report.get("records") or []
            if record.get("status") in requested_statuses
        ]
        if not records:
            if report.get("availability") in {"partial", "unavailable"}:
                coverage = (report.get("data_quality") or {}).get("coverage") or {}
                if (
                    report.get("availability") == "partial"
                    and coverage.get("expected_area_count") is not None
                ):
                    return (
                        "PARTIAL current occupancy: "
                        f'{coverage.get("verified_reading_count", 0)} verified / '
                        f'{coverage["expected_area_count"]} expected areas; '
                        f'{coverage.get("unknown_area_count", 0)} unknown. '
                        "No complete occupancy total is reported."
                    )
                unresolved_selection = _unresolved_selection_answer(report)
                if unresolved_selection:
                    return unresolved_selection
                return (
                    "A verified current occupancy total is unavailable because the live LEAP "
                    "hierarchy does not completely map to authorized leaf areas. No parent-child "
                    "or database-snapshot totals were substituted."
                )
            return (
                "No verified live areas currently match the requested occupancy "
                "state in the selected authorized scope."
            )
        states_requested = requests_unoccupied and requests_occupied
        labels = [
            f'{record.get("area_name")} ({record.get("floor_name")})'
            + (f': {record["status"]}' if states_requested else "")
            for record in records
        ]
        if report.get("availability") in {"partial", "unavailable"}:
            data_quality = report.get("data_quality") or {}
            coverage = data_quality.get("coverage") or {}
            coverage_label = ""
            if coverage.get("expected_area_count") is not None:
                coverage_label = (
                    "PARTIAL: "
                    f'{coverage.get("verified_reading_count", 0)} verified / '
                    f'{coverage["expected_area_count"]} expected; '
                    f'{coverage.get("unknown_area_count", 0)} unknown. '
                )
            warning = (
                data_quality.get("note")
                if data_quality.get("status") != "available"
                else "Some areas have no valid live reading. Unknown areas are not counted "
                "as occupied or unoccupied."
            ) or (
                "The live LEAP hierarchy or requested scope is incomplete. "
                "No aggregate total is reported."
            )
            if "no aggregate total" not in warning.casefold():
                warning += " No aggregate total is reported."
            observed_statuses = {
                record.get("status")
                for record in records
            }
            unknown_records = [
                record
                for record in report.get("records") or []
                if record.get("status") not in {"occupied", "unoccupied"}
            ]
            unknown_labels = [
                f'{record.get("area_name")} ({record.get("floor_name")}): '
                f'{str(record.get("status") or "unknown").replace("_", " ")}'
                for record in unknown_records
            ]
            unknown_detail = (
                " Unknown/unresolved areas: " + ", ".join(unknown_labels) + "."
                if unknown_labels
                else ""
            )
            missing_states = [
                f"No verified {status} areas were found in the resolved portion "
                "of this live scope."
                for status, requested in (
                    ("occupied", requests_occupied),
                    ("unoccupied", requests_unoccupied),
                )
                if requested and status not in observed_statuses
            ]
            scope_warning = (
                "The area-group mapping did not resolve; only exact live tree descendants "
                "with canonical authorized leaf IDs are included."
                if "area_group_mapping_unresolved" in data_quality.get("issues", {})
                else "The live LEAP hierarchy is incomplete, so this list may be incomplete."
                if data_quality.get("status") != "available"
                else "The live hierarchy is resolved; missing readings remain unknown."
            )
            return (
                coverage_label
                + "Verified live areas in the resolved portion of the requested scope: "
                + ", ".join(labels)
                + ". "
                + scope_warning
                + " "
                + unknown_detail
                + (" ".join(missing_states) + " " if missing_states else "")
                + warning
            )
        return "Matching live areas: " + ", ".join(labels) + "."

    if report.get("availability") in {"partial", "unavailable"}:
        if selection.get("not_found"):
            return (
                f"No authorized area or group matching{label or ' the requested area'} "
                "was found in the verified live LEAP hierarchy."
            )
        verified_records = [
            record
            for record in report.get("records") or []
            if record.get("status") in {"occupied", "unoccupied"}
        ]
        if verified_records and selection.get("kind") != "floor":
            states = ", ".join(
                f'{record.get("area_name")} ({record.get("floor_name")}): '
                f'{record["status"]}'
                for record in verified_records
            )
            note = (report.get("data_quality") or {}).get("note") or (
                "The live LEAP hierarchy is incomplete. No aggregate total is reported."
            )
            if "no aggregate total" not in note.casefold():
                note += " No aggregate total or percentage is reported."
            coverage = (report.get("data_quality") or {}).get("coverage") or {}
            coverage_label = (
                "PARTIAL: "
                f'{coverage.get("verified_reading_count", 0)} verified / '
                f'{coverage["expected_area_count"]} expected; '
                f'{coverage.get("unknown_area_count", 0)} unknown. '
                if coverage.get("expected_area_count") is not None
                else ""
            )
            return (
                coverage_label
                + "Verified live area states in the resolved portion"
                f"{label}: {states}. {note}"
            )
        coverage = (report.get("data_quality") or {}).get("coverage") or {}
        if (
            report.get("availability") == "partial"
            and coverage.get("expected_area_count") is not None
        ):
            return (
                "PARTIAL current occupancy"
                + (f" for {selected_name}" if selected_name else "")
                + ": "
                + f'{coverage.get("verified_reading_count", 0)} verified / '
                + f'{coverage["expected_area_count"]} expected areas; '
                + f'{coverage.get("unknown_area_count", 0)} unknown. '
                + "No complete occupancy total or percentage is reported. "
                + (report.get("data_quality") or {}).get("note", "")
            )
        unresolved_selection = _unresolved_selection_answer(report)
        if unresolved_selection:
            return unresolved_selection
        if coverage.get("expected_area_count") is not None:
            return (
                "PARTIAL current occupancy: "
                f'{coverage.get("verified_reading_count", 0)} verified / '
                f'{coverage["expected_area_count"]} expected areas; '
                f'{coverage.get("unknown_area_count", 0)} unknown. '
                "No complete floor or building occupancy percentage is reported."
            )
        return (
            "A verified current occupancy total is unavailable because the live LEAP "
            "hierarchy does not completely map to authorized leaf areas. No parent-child "
            "or database-snapshot totals were substituted."
        )

    if selection.get("kind") == "area" and len(report.get("records") or []) == 1:
        record = report["records"][0]
        status = record.get("status", "unknown").replace("_", " ")
        return (
            f'Current occupancy{label} on {record.get("floor_name")}: {status}. '
            f'Live status captured at {report.get("captured_at")}.'
        )

    if len(floors) > 1 and (report.get("filters") or {}).get("comparison"):
        comparisons = []
        for floor in floors:
            summary = floor["summary"]
            if (
                floor["data_quality"]["status"] != "available"
                or summary.get("occupied") is None
                or summary.get("unoccupied") is None
            ):
                comparisons.append(partial_floor_description(floor))
            else:
                description = (
                    f'{floor["floor_name"]}: {summary["occupied"]} occupied, '
                    f'{summary["unoccupied"]} unoccupied, '
                    f'{summary["unknown"]} unknown, {summary["offline"]} offline, '
                    f'{summary["no_reading"]} no reading across '
                    f'{summary["total_leaf_areas"]} leaf areas'
                )
                if re.search(r"\bpercent(?:age)?\b", normalized_question):
                    occupancy_percent = summary.get("occupancy_percent")
                    percentage = (
                        f"{occupancy_percent}%"
                        if occupancy_percent is not None
                        else "unknown"
                    )
                    denominator = (
                        summary["occupied"]
                        + summary["unoccupied"]
                    )
                    description += (
                        f" ({percentage} of areas with valid readings; "
                        f"denominator: {denominator})"
                    )
                comparisons.append(description)
        return f'Current occupancy comparison{" " + label if label else ""}: ' + "; ".join(comparisons) + "."

    asks_percentage = re.search(r"\bpercent(?:age)?\b", normalized_question) is not None
    asks_by_floor = re.search(
        r"\b(?:by floor|floor[- ]wise|each floor|every floor)\b",
        normalized_question,
    ) is not None
    if asks_by_floor and len(floors) > 1:
        breakdown = []
        for floor in floors:
            floor_summary = floor["summary"]
            if (
                floor["data_quality"]["status"] != "available"
                or floor_summary.get("occupied") is None
                or floor_summary.get("unoccupied") is None
            ):
                breakdown.append(partial_floor_description(floor))
                continue
            description = (
                f'{floor["floor_name"]}: {floor_summary["occupied"]} occupied, '
                f'{floor_summary["unoccupied"]} unoccupied, '
                f'{floor_summary["unknown"]} unknown, {floor_summary["offline"]} offline, '
                f'{floor_summary["no_reading"]} no reading across '
                f'{floor_summary["total_leaf_areas"]} leaf areas'
            )
            if asks_percentage:
                occupancy_percent = floor_summary.get("occupancy_percent")
                percentage = (
                    f"{occupancy_percent}%"
                    if occupancy_percent is not None
                    else "unknown"
                )
                denominator = (
                    summary.get("occupied", 0)
                    + summary.get("unoccupied", 0)
                )
                description += (
                    f" ({percentage} of areas with valid readings; "
                    f"denominator: {denominator})"
                )
            breakdown.append(description)
        return "Current occupancy by floor: " + "; ".join(breakdown) + "."

    summary = report["summary"]
    floor_label = (
        floors[0].get("floor_name")
        if len(floors) == 1
        else "the authorized floors"
    )
    occupancy_percent = summary.get("occupancy_percent")
    percentage = (
        f" Occupancy is {occupancy_percent}% of areas with valid readings "
        f"(denominator: {summary['occupied'] + summary['unoccupied']} areas)."
        if asks_percentage and occupancy_percent is not None
        else " Occupancy percentage is unknown because there are no verified known areas."
        if asks_percentage
        else ""
    )
    return (
        f'Current occupancy{label} on {floor_label}: {summary["occupied"]} occupied, '
        f'{summary["unoccupied"]} unoccupied, {summary["unknown"]} unknown, '
        f'{summary["offline"]} offline, and {summary["no_reading"]} with no reading '
        f'across {summary["total_leaf_areas"]} unique leaf areas. '
        f'Snapshot captured at {report.get("captured_at")}.{percentage}'
    )
