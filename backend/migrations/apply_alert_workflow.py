"""Create persistent alert acknowledgement, user action, event, and complaint tables.

Usage (from the backend directory):
  python migrations/apply_alert_workflow.py upgrade
  python migrations/apply_alert_workflow.py downgrade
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

from app.models.alert_workflow import (
    AlertAcknowledgement,
    AlertComplaint,
    AlertUserAction,
    AlertWorkflowEvent,
)

_TABLES = (
    AlertAcknowledgement.__table__,
    AlertUserAction.__table__,
    AlertWorkflowEvent.__table__,
    AlertComplaint.__table__,
)


def upgrade(bind: Engine | Connection) -> None:
    for table in _TABLES:
        table.create(bind, checkfirst=True)


def downgrade(bind: Engine | Connection) -> None:
    for table in reversed(_TABLES):
        table.drop(bind, checkfirst=True)


def main() -> None:
    if len(sys.argv) != 2 or sys.argv[1] not in {"upgrade", "downgrade"}:
        print("Usage: python migrations/apply_alert_workflow.py <upgrade|downgrade>")
        sys.exit(2)
    from app.database.session import engine

    (upgrade if sys.argv[1] == "upgrade" else downgrade)(engine)
    print(f"Alert workflow tables {sys.argv[1]} complete.")


if __name__ == "__main__":
    main()
