"""
Seed dashboard semantic model (Phase 2).

Creates dashboard_dataset, dashboard_metric, dashboard_dimension tables and
inserts Energy Usage, Space Utilization, and Occupancy Trend definitions.

Usage:
    python migrations/seed_dashboard_semantic_model.py
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.database.migrate_dashboard_semantic import (  # noqa: E402
    dashboard_semantic_tables_present,
    ensure_dashboard_semantic_tables,
    seed_dashboard_semantic_model,
)
from app.database.session import SessionLocal, engine  # noqa: E402


def main() -> None:
    ensure_dashboard_semantic_tables(engine)
    if not dashboard_semantic_tables_present(engine):
        raise RuntimeError("Dashboard semantic tables were not created")

    db = SessionLocal()
    try:
        created = seed_dashboard_semantic_model(db)
    finally:
        db.close()

    print("Dashboard semantic model seeded:")
    print(f"  datasets created: {created['datasets']}")
    print(f"  metrics created: {created['metrics']}")
    print(f"  dimensions created: {created['dimensions']}")


if __name__ == "__main__":
    main()
