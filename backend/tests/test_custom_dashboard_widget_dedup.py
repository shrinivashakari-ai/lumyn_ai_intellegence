from datetime import datetime, timezone
from types import SimpleNamespace

from app.custom_dashboard import persistence_service


def _widget(
    widget_id,
    title,
    updated_at,
    external_id="graph-1",
    enabled=True,
    is_system=False,
):
    return SimpleNamespace(
        id=widget_id,
        external_id=external_id,
        title=title,
        updated_at=updated_at,
        created_at=updated_at,
        enabled=enabled,
        dashboard_id=widget_id,
        widget_type="custom_chart",
        visualization="bar",
        legacy_config={},
        query_config={},
        chart_config=None,
        layout=None,
        sort_order=0,
        refresh_interval_seconds=300,
        last_refreshed_at=None,
        is_system=is_system,
        system_key=None,
    )


def _dashboard(variant, widget, page="energy"):
    return SimpleNamespace(
        variant_slug=variant,
        dashboard_type=page,
        slug="default",
        owner_user_id=42,
        is_template=False,
        id=widget.id,
        widgets=[widget],
    )


def test_latest_graph_definition_wins_over_older_variant_copies(monkeypatch):
    monkeypatch.setattr(
        persistence_service,
        "widget_to_response",
        lambda widget, page: {"id": widget.external_id, "title": widget.title, "page": page},
    )
    older = datetime(2026, 10, 20, tzinfo=timezone.utc)
    newer = datetime(2026, 10, 27, tzinfo=timezone.utc)
    dashboards = [
        _dashboard("customized", _widget(3, "Customized graph", newer)),
        _dashboard("advanced", _widget(1, "Stale Advanced graph", older)),
        _dashboard("basic", _widget(2, "Stale Basic graph", older)),
    ]

    result = persistence_service._select_latest_variant_widget_copies(dashboards)

    assert result == [{"id": "graph-1", "title": "Customized graph", "page": "energy"}]


def test_customized_wins_when_duplicate_timestamps_match(monkeypatch):
    monkeypatch.setattr(
        persistence_service,
        "widget_to_response",
        lambda widget, page: {"id": widget.external_id, "title": widget.title, "page": page},
    )
    same_time = datetime(2026, 10, 27, tzinfo=timezone.utc)
    dashboards = [
        _dashboard("advanced", _widget(2, "Advanced graph", same_time)),
        _dashboard("customized", _widget(3, "Customized graph", same_time)),
    ]

    result = persistence_service._select_latest_variant_widget_copies(dashboards)

    assert result[0]["title"] == "Customized graph"


def test_customized_is_canonical_even_when_legacy_copy_is_newer(monkeypatch):
    monkeypatch.setattr(
        persistence_service,
        "widget_to_response",
        lambda widget, page: {"id": widget.external_id, "title": widget.title, "page": page},
    )
    older = datetime(2026, 10, 20, tzinfo=timezone.utc)
    newer = datetime(2026, 10, 27, tzinfo=timezone.utc)
    dashboards = [
        _dashboard("basic", _widget(1, "Energy00", newer, external_id="old-basic-id")),
        _dashboard("advanced", _widget(2, "ENERGY00", newer, external_id="old-advanced-id")),
        _dashboard("customized", _widget(3, "energy00", older, external_id="canonical-id")),
    ]

    result = persistence_service._select_latest_variant_widget_copies(dashboards)

    assert result == [{"id": "canonical-id", "title": "energy00", "page": "energy"}]


def test_same_title_on_different_dashboard_pages_is_not_merged(monkeypatch):
    monkeypatch.setattr(
        persistence_service,
        "widget_to_response",
        lambda widget, page: {"id": widget.external_id, "title": widget.title, "page": page},
    )
    stamp = datetime(2026, 10, 27, tzinfo=timezone.utc)
    energy = _dashboard("customized", _widget(1, "Energy00", stamp, external_id="energy-id"))
    space = _dashboard("customized", _widget(2, "Energy00", stamp, external_id="space-id"), page="space")

    result = persistence_service._select_latest_variant_widget_copies([energy, space])

    assert {(row["id"], row["page"]) for row in result} == {
        ("energy-id", "energy"),
        ("space-id", "space"),
    }


def test_same_title_system_widgets_are_not_merged(monkeypatch):
    monkeypatch.setattr(
        persistence_service,
        "widget_to_response",
        lambda widget, page: {"id": widget.external_id, "title": widget.title, "page": page},
    )
    stamp = datetime(2026, 10, 27, tzinfo=timezone.utc)
    dashboards = [
        _dashboard("basic", _widget(1, "Energy", stamp, external_id="system-basic", is_system=True)),
        _dashboard("customized", _widget(2, "Energy", stamp, external_id="system-custom", is_system=True)),
    ]

    result = persistence_service._select_latest_variant_widget_copies(dashboards)

    assert len(result) == 2
