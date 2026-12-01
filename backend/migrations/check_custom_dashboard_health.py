"""
Custom Dashboard v1 post-deploy health check.

Usage:
  python migrations/check_custom_dashboard_health.py
  python migrations/check_custom_dashboard_health.py --json report.json
  python migrations/check_custom_dashboard_health.py --skip-query
  python migrations/check_custom_dashboard_health.py --skip-redis
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Any

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

try:
    from dotenv import load_dotenv

    for env_file in ("environment.env", ".env", "../environment.env", "../.env"):
        if os.path.isfile(env_file):
            load_dotenv(env_file)
            break
except ImportError:
    pass

from sqlalchemy import create_engine, func, text
from sqlalchemy.orm import Session

DATABASE_URL = os.getenv("DATABASE_HOST_URL")


def _status(ok: bool, detail: str = "") -> dict[str, Any]:
    return {"ok": ok, "label": "PASS" if ok else "FAIL", "detail": detail}


def check_timescale(engine) -> dict[str, Any]:
    from app.database.timescale_analytics import (
        CONTINUOUS_AGGREGATES,
        HYPERTABLES,
        get_analytics_status,
        timescale_extension_installed,
    )

    with engine.connect() as conn:
        extension_ok = timescale_extension_installed(conn)
        if not extension_ok:
            return {
                "ok": False,
                "label": "FAIL",
                "detail": "TimescaleDB extension not installed",
                "extension": False,
                "hypertables": {},
                "continuous_aggregates": {},
                "fact_table": False,
            }
        status = get_analytics_status(conn)
        hypertable_ok = all(status.hypertables.values())
        ca_ok = all(status.continuous_aggregates.values())
        fact_ok = status.fact_table_exists
        ok = extension_ok and hypertable_ok and ca_ok and fact_ok
        missing_ht = [name for name in HYPERTABLES if not status.hypertables.get(name)]
        missing_ca = [name for name in CONTINUOUS_AGGREGATES if not status.continuous_aggregates.get(name)]
        detail_parts = []
        if missing_ht:
            detail_parts.append(f"missing hypertables: {', '.join(missing_ht)}")
        if missing_ca:
            detail_parts.append(f"missing CAs: {', '.join(missing_ca)}")
        if not fact_ok:
            detail_parts.append("space_utilization_daily_fact missing")
        return {
            "ok": ok,
            "label": "PASS" if ok else "FAIL",
            "detail": "; ".join(detail_parts) if detail_parts else "extension, hypertables, CAs, fact table ready",
            "extension": extension_ok,
            "hypertables": status.hypertables,
            "continuous_aggregates": status.continuous_aggregates,
            "fact_table": fact_ok,
        }


def check_semantic_model(engine) -> dict[str, Any]:
    from app.custom_dashboard.models import DashboardDataset, DashboardDimension, DashboardMetric
    from app.database.migrate_dashboard_semantic import dashboard_semantic_tables_present

    if not dashboard_semantic_tables_present(engine):
        return _status(False, "dashboard_dataset/metric/dimension tables missing")

    with Session(engine) as db:
        dataset_count = db.query(func.count(DashboardDataset.id)).scalar() or 0
        metric_count = db.query(func.count(DashboardMetric.id)).scalar() or 0
        dimension_count = db.query(func.count(DashboardDimension.id)).scalar() or 0
        keys = [
            row[0]
            for row in db.query(DashboardDataset.key)
            .filter(DashboardDataset.enabled.is_(True))
            .order_by(DashboardDataset.key)
            .all()
        ]

    expected = {"energy_usage", "space_utilization", "occupancy_trend"}
    missing = sorted(expected - set(keys))
    ok = dataset_count >= 3 and metric_count > 0 and dimension_count > 0 and not missing
    detail = (
        f"datasets={dataset_count}, metrics={metric_count}, dimensions={dimension_count}, keys={keys}"
    )
    if missing:
        detail += f"; missing seeds: {', '.join(missing)}"
    return {"ok": ok, "label": "PASS" if ok else "FAIL", "detail": detail, "dataset_keys": keys}


def check_persistence(engine) -> dict[str, Any]:
    from app.database.migrate_custom_dashboard_persistence import (
        custom_dashboard_persistence_tables_present,
    )

    if not custom_dashboard_persistence_tables_present(engine):
        return _status(False, "dashboards/dashboard_widgets/share/audit tables missing")
    return _status(True, "dashboards, widgets, shares, audit, import state ready")


def check_query_engine(engine) -> dict[str, Any]:
    from app.models.user_model import User
    from app.custom_dashboard.query_engine import execute_dashboard_query
    from app.custom_dashboard.schemas import DashboardQueryRequest
    from app.database.session import SessionLocal

    db = SessionLocal()
    try:
        user = db.query(User).order_by(User.id.asc()).first()
        if user is None:
            return _status(False, "no users in database for query smoke test")

        payload = DashboardQueryRequest(
            dataset="energy_usage",
            metrics=[{"key": "consumption", "aggregation": "SUM"}],
            dimensions=["floor"],
            granularity="day",
            time_range={"from": "2026-01-01", "to": "2026-01-07"},
        )
        result = execute_dashboard_query(db, payload, user)
        ok = isinstance(result.columns, list) and isinstance(result.rows, list)
        return {
            "ok": ok,
            "label": "PASS" if ok else "FAIL",
            "detail": f"columns={len(result.columns)}, rows={len(result.rows)}",
        }
    except Exception as exc:
        return _status(False, str(exc))
    finally:
        db.close()


def check_cache() -> dict[str, Any]:
    from app.custom_dashboard.query_cache import get_query_cache

    cache = get_query_cache()
    backend = type(cache).__name__
    redis_url = os.getenv("REDIS_URL") or os.getenv("CUSTOM_DASHBOARD_REDIS_URL")
    if redis_url:
        try:
            import redis  # type: ignore

            client = redis.from_url(redis_url, socket_connect_timeout=2, socket_timeout=2)
            client.ping()
            return {
                "ok": True,
                "label": "PASS",
                "detail": f"Redis reachable ({backend})",
                "backend": backend,
            }
        except Exception as exc:
            return {
                "ok": True,
                "label": "PASS",
                "detail": f"Redis unreachable; in-memory fallback active ({exc})",
                "backend": backend,
            }
    return {
        "ok": True,
        "label": "PASS",
        "detail": f"REDIS_URL unset; in-memory cache ({backend})",
        "backend": backend,
    }


def check_feature_flag() -> dict[str, Any]:
    from app.custom_dashboard.feature_flags import is_custom_dashboard_enabled

    enabled = is_custom_dashboard_enabled()
    return {
        "ok": enabled,
        "label": "PASS" if enabled else "WARN",
        "detail": "CUSTOM_DASHBOARD_ENABLED=true" if enabled else "CUSTOM_DASHBOARD_ENABLED=false (routes disabled)",
    }


def check_raw_data_counts(engine) -> dict[str, int]:
    tables = ("area_energy_stats", "area_occupancy_stats", "occupancy_logs")
    counts: dict[str, int] = {}
    with engine.connect() as conn:
        for table in tables:
            try:
                counts[table] = int(
                    conn.execute(text(f"SELECT COUNT(*) FROM {table}")).scalar() or 0
                )
            except Exception:
                counts[table] = -1
    return counts


def print_report(report: dict[str, Any]) -> None:
    print("CUSTOM DASHBOARD HEALTH")
    print()
    sections = [
        ("Timescale", report["timescale"]),
        ("Semantic Model", report["semantic_model"]),
        ("Query Engine", report["query_engine"]),
        ("Persistence", report["persistence"]),
        ("Cache", report["cache"]),
    ]
    for name, section in sections:
        print(f"{name}: {section['label']}")
        if section.get("detail"):
            print(f"  {section['detail']}")
    flag = report.get("feature_flag", {})
    if flag:
        print(f"Feature Flag: {flag.get('label', 'PASS')}")
        if flag.get("detail"):
            print(f"  {flag['detail']}")
    counts = report.get("raw_data_counts", {})
    if counts:
        print()
        print("Raw data row counts:")
        for table, count in counts.items():
            print(f"  {table}: {count}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Custom Dashboard v1 health check")
    parser.add_argument("--json", help="Write JSON report to path")
    parser.add_argument("--skip-query", action="store_true", help="Skip query engine smoke test")
    parser.add_argument("--skip-redis", action="store_true", help="Skip cache probe")
    args = parser.parse_args()

    if not DATABASE_URL:
        print("ERROR: DATABASE_HOST_URL not set")
        return 1

    engine = create_engine(DATABASE_URL)
    report: dict[str, Any] = {
        "timescale": check_timescale(engine),
        "semantic_model": check_semantic_model(engine),
        "persistence": check_persistence(engine),
        "query_engine": _status(True, "skipped") if args.skip_query else check_query_engine(engine),
        "cache": _status(True, "skipped") if args.skip_redis else check_cache(),
        "feature_flag": check_feature_flag(),
        "raw_data_counts": check_raw_data_counts(engine),
    }

    print_report(report)

    if args.json:
        with open(args.json, "w", encoding="utf-8") as handle:
            json.dump(report, handle, indent=2)
            print(f"\nWrote {args.json}")

    core_ok = all(
        report[key]["ok"]
        for key in (
            "timescale",
            "semantic_model",
            "persistence",
            "query_engine",
            "cache",
        )
    )
    return 0 if core_ok else 1


if __name__ == "__main__":
    sys.exit(main())
