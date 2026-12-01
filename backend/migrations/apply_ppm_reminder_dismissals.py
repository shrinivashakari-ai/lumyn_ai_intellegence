"""Create or remove per-user PPM reminder dismissals.

Usage (from the backend directory):
  python migrations/apply_ppm_reminder_dismissals.py upgrade
  python migrations/apply_ppm_reminder_dismissals.py downgrade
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

from app.models.ppm_reminder_dismissal import PPMReminderDismissal


def upgrade(bind: Engine | Connection) -> None:
    """Create the dismissal table without changing existing schedules."""
    PPMReminderDismissal.__table__.create(bind, checkfirst=True)


def downgrade(bind: Engine | Connection) -> None:
    """Remove only the dismissal table."""
    PPMReminderDismissal.__table__.drop(bind, checkfirst=True)


def main() -> None:
    if len(sys.argv) != 2 or sys.argv[1] not in {"upgrade", "downgrade"}:
        print(
            "Usage: python migrations/apply_ppm_reminder_dismissals.py "
            "<upgrade|downgrade>"
        )
        sys.exit(2)

    from app.database.session import engine

    operation = upgrade if sys.argv[1] == "upgrade" else downgrade
    operation(engine)
    print(f"PPM reminder dismissals {sys.argv[1]} complete.")


if __name__ == "__main__":
    main()
