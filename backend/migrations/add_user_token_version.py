"""
Adds per-user JWT token versioning for session invalidation.

Run once against Postgres:
  python migrations/add_user_token_version.py

Requires: DATABASE_HOST_URL in environment.env or .env
"""

import os
import sys

try:
    from dotenv import load_dotenv

    for env_file in ("environment.env", ".env", "../environment.env", "../.env"):
        if os.path.isfile(env_file):
            load_dotenv(env_file)
            break
except ImportError:
    pass

from sqlalchemy import create_engine, text

DATABASE_URL = os.getenv("DATABASE_HOST_URL")
if not DATABASE_URL:
    print("ERROR: DATABASE_HOST_URL not set. Set it in environment.env or .env")
    sys.exit(1)

engine = create_engine(DATABASE_URL)


def apply_schema():
    try:
        with engine.connect() as conn:
            print("Adding users.token_version...")
            conn.execute(
                text(
                    "ALTER TABLE users "
                    "ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0"
                )
            )
            conn.commit()
            print("Done.")
    except Exception as exc:
        print(f"Failed: {exc}")
        sys.exit(1)


if __name__ == "__main__":
    apply_schema()
