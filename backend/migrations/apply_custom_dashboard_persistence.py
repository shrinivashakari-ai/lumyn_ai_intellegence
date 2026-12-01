"""
Apply custom dashboard persistence tables (Phase 5).

Usage:
    python migrations/apply_custom_dashboard_persistence.py
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.database.migrate_custom_dashboard_persistence import (  # noqa: E402
    custom_dashboard_persistence_tables_present,
    ensure_custom_dashboard_persistence_tables,
)
from app.database.session import engine  # noqa: E402


def main() -> None:
    ensure_custom_dashboard_persistence_tables(engine)
    if not custom_dashboard_persistence_tables_present(engine):
        raise RuntimeError("Custom dashboard persistence tables were not created")
    print("Custom dashboard persistence tables are ready.")


if __name__ == "__main__":
    main()
