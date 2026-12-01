"""Interactively create a Superadmin using the site's configured database."""
from __future__ import annotations

import getpass
import logging
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy.exc import SQLAlchemyError

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / "environment.env")


def create_superadmin(db, name: str, email: str, password: str):
    from app.core.security import get_password_hash, validate_password_strength
    from app.models.user_model import User

    name = name.strip()
    email = email.strip()
    if not name or not email:
        raise ValueError("Name and email are required")
    validate_password_strength(password)

    if db.query(User).filter(User.email == email).first() is not None:
        raise ValueError("A user with this email already exists; refusing to replace it")

    user = User(
        name=name,
        email=email,
        hashed_password=get_password_hash(password),
        role="Superadmin",
        change_password=False,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def main() -> int:
    if not os.getenv("DATABASE_HOST_URL"):
        print(
            "DATABASE_HOST_URL is not set. Configure it in "
            f"{BASE_DIR / 'environment.env'} or the process environment.",
            file=sys.stderr,
        )
        return 2

    from app.database.session import SessionLocal

    name = input("Name: ").strip()
    email = input("Email: ").strip()
    password = getpass.getpass("Password (minimum 12 characters): ")
    db = SessionLocal()
    try:
        user = create_superadmin(db, name, email, password)
        print(f"Superadmin user '{user.name}' ({user.email}) created successfully.")
        return 0
    except ValueError as exc:
        db.rollback()
        print(str(exc), file=sys.stderr)
        return 2
    except SQLAlchemyError:
        db.rollback()
        logging.exception("Database error during Superadmin bootstrap")
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
