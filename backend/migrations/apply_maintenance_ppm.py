"""Create maintenance schedule, reminder, email-delivery, and audit tables.

Usage (from the backend directory):
  python migrations/apply_maintenance_ppm.py upgrade
  python migrations/apply_maintenance_ppm.py downgrade
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

try:
    from dotenv import load_dotenv

    for env_file in ("environment.env", ".env", "../environment.env", "../.env"):
        if os.path.isfile(env_file):
            load_dotenv(env_file)
            break
except ImportError:
    pass

from sqlalchemy.engine import Connection, Engine

from app.models.maintenance_ppm import (
    MaintenanceEmailDelivery,
    MaintenanceEvent,
    MaintenanceReminder,
    MaintenanceSchedule,
)

_TABLES = (
    MaintenanceSchedule.__table__,
    MaintenanceReminder.__table__,
    MaintenanceEmailDelivery.__table__,
    MaintenanceEvent.__table__,
)


def upgrade(bind: Engine | Connection) -> None:
    for table in _TABLES:
        table.create(bind, checkfirst=True)


def downgrade(bind: Engine | Connection) -> None:
    for table in reversed(_TABLES):
        table.drop(bind, checkfirst=True)


def main() -> None:
    if len(sys.argv) != 2 or sys.argv[1] not in {"upgrade", "downgrade"}:
        print("Usage: python migrations/apply_maintenance_ppm.py <upgrade|downgrade>")
        sys.exit(2)
    from app.database.session import engine

    (upgrade if sys.argv[1] == "upgrade" else downgrade)(engine)
    print(f"PPM maintenance tables {sys.argv[1]} complete.")


if __name__ == "__main__":
    main()
