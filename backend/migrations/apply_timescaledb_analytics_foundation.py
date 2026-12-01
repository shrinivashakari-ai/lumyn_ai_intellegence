
"""
Apply TimescaleDB analytics foundation (Phase 1).

Usage from the lutron_backend project directory:
  python migrations/apply_timescaledb_analytics_foundation.py --status
  python migrations/apply_timescaledb_analytics_foundation.py --validate-only
  python migrations/apply_timescaledb_analytics_foundation.py
      --skip-backfill
  python migrations/apply_timescaledb_analytics_foundation.py
      --skip-utilization-backfill
  python migrations/apply_timescaledb_analytics_foundation.py
      --space-utilization-only
  python migrations/apply_timescaledb_analytics_foundation.py
      --energy-summary-only
  python migrations/apply_timescaledb_analytics_foundation.py
      --recreate-cas

Security:
  The PostgreSQL password is entered through a hidden prompt.
  Do not put passwords directly in this script or share them in logs.
"""

from __future__ import annotations

import argparse
import os
import sys
from getpass import getpass
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker

# Resolve paths independently of the directory from which Python is launched.
SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent

if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))


def load_environment() -> None:
    """Load the first available project environment file without overwriting
    environment variables already supplied by PowerShell.
    """
    try:
        from dotenv import load_dotenv
    except ImportError:
        return

    candidates = (
        PROJECT_ROOT / "environment.env",
        PROJECT_ROOT / ".env",
        PROJECT_ROOT.parent / "environment.env",
        PROJECT_ROOT.parent / ".env",
    )

    for env_file in candidates:
        if env_file.is_file():
            load_dotenv(dotenv_path=env_file, override=False)
            break


def build_database_url(args: argparse.Namespace) -> URL:
    """Build a PostgreSQL URL using a hidden password prompt.

    If DATABASE_HOST_URL exists, retain its connection settings but replace
    the password with the value entered by the user.
    """
    configured_url = os.getenv("DATABASE_HOST_URL", "").strip()

    if configured_url:
        try:
            parsed_url = make_url(configured_url)
        except Exception as exc:
            raise ValueError(
                "DATABASE_HOST_URL is invalid. Check its format in your "
                "environment configuration."
            ) from exc

        if parsed_url.drivername.split("+", 1)[0] not in {"postgres", "postgresql"}:
            raise ValueError(
                "DATABASE_HOST_URL must use a PostgreSQL connection URL."
            )

        if args.status:
            # Status checks use the configured credentials without prompting.
            db_url = parsed_url.set(drivername="postgresql+psycopg2")
            os.environ["DATABASE_HOST_URL"] = db_url.render_as_string(
                hide_password=False
            )
            return db_url

        # Retain host, port, database, username and query parameters while
        # refreshing a stale saved password through a hidden prompt.
        username = parsed_url.username or args.user
        password = getpass(
            f"PostgreSQL password for {username} "
            f"at {parsed_url.host or args.host} (input hidden): "
        )

        if not password:
            raise ValueError("The PostgreSQL password cannot be empty.")

        db_url = parsed_url.set(
            drivername="postgresql+psycopg2",
            username=username,
            password=password,
        )

    else:
        password = getpass(
            f"PostgreSQL password for {args.user} "
            f"at {args.host} (input hidden): "
        )

        if not password:
            raise ValueError("The PostgreSQL password cannot be empty.")

        db_url = URL.create(
            drivername="postgresql+psycopg2",
            username=args.user,
            password=password,
            host=args.host,
            port=args.port,
            database=args.database,
        )

    # The URL is held in the current process environment for compatibility
    # with project code that reads DATABASE_HOST_URL.
    os.environ["DATABASE_HOST_URL"] = db_url.render_as_string(
        hide_password=False
    )

    return db_url


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Apply TimescaleDB analytics foundation (Phase 1)"
    )

    parser.add_argument(
        "--skip-backfill",
        action="store_true",
        help="Skip continuous aggregate refresh backfill",
    )
    parser.add_argument(
        "--skip-utilization-backfill",
        action="store_true",
        help="Skip daily/hourly utilization fact backfill",
    )
    parser.add_argument(
        "--space-utilization-only",
        action="store_true",
        help=(
            "Create and backfill only daily/hourly Space Utilization fact "
            "tables; does not require TimescaleDB"
        ),
    )
    parser.add_argument(
        "--energy-summary-only",
        action="store_true",
        help=(
            "Create live PostgreSQL energy summary views when TimescaleDB "
            "is unavailable; leaves the full Timescale migration unchanged"
        ),
    )
    parser.add_argument(
        "--utilization-days",
        type=int,
        default=7,
        help="Days of utilization facts to backfill (default: 7)",
    )
    parser.add_argument(
        "--status",
        action="store_true",
        help="Print analytics object status and exit",
    )
    parser.add_argument(
        "--validate-only",
        action="store_true",
        help="Check status and run validation without applying migration",
    )
    parser.add_argument(
        "--recreate-cas",
        action="store_true",
        help="Drop and recreate energy/occupancy continuous aggregates",
    )

    args = parser.parse_args()

    if args.utilization_days < 1:
        parser.error("--utilization-days must be at least 1")

    if args.status and args.validate_only:
        parser.error("--status and --validate-only cannot be combined")

    if args.recreate_cas and (args.status or args.validate_only):
        parser.error("--recreate-cas cannot be combined with status/validation")
    if args.space_utilization_only and (
        args.status or args.validate_only or args.recreate_cas
    ):
        parser.error(
            "--space-utilization-only cannot be combined with status, "
            "validation, or continuous aggregate recreation"
        )
    if args.energy_summary_only and (
        args.status
        or args.validate_only
        or args.recreate_cas
        or args.space_utilization_only
    ):
        parser.error(
            "--energy-summary-only cannot be combined with status, validation, "
            "continuous aggregate recreation, or --space-utilization-only"
        )

    return args


def apply_energy_summary_only(engine) -> int:
    """Create live PostgreSQL energy summary views without requiring TimescaleDB."""
    from app.database.timescale_analytics import (
        POSTGRES_ENERGY_SUMMARY_VIEW_COMMENT,
        index_exists,
        table_exists,
    )

    definitions = {
        "energy_hourly_summary": """
            SELECT
                date_trunc('hour', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS bucket,
                area_id,
                processor_id,
                SUM("energy_consumed_in_Wh") AS total_energy_consumed,
                SUM("energy_saved_in_Wh") AS total_energy_saved,
                AVG(instantaneous_power) AS avg_power,
                MAX(instantaneous_max_power) AS peak_power,
                COUNT(*) AS sample_count
            FROM public.area_energy_stats
            WHERE created_at IS NOT NULL
            GROUP BY 1, 2, 3
        """,
        "energy_daily_summary": """
            SELECT
                date_trunc('day', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS bucket,
                area_id,
                processor_id,
                SUM("energy_consumed_in_Wh") AS total_energy_consumed,
                SUM("energy_saved_in_Wh") AS total_energy_saved,
                AVG(instantaneous_power) AS avg_power,
                MAX(instantaneous_max_power) AS peak_power,
                COUNT(*) AS sample_count
            FROM public.area_energy_stats
            WHERE created_at IS NOT NULL
            GROUP BY 1, 2, 3
        """,
    }
    energy_indexes = {
        "ix_area_energy_stats_area_id_created_at": (
            "CREATE INDEX IF NOT EXISTS ix_area_energy_stats_area_id_created_at "
            "ON public.area_energy_stats (area_id, created_at DESC)"
        ),
        "ix_area_energy_stats_processor_id_created_at": (
            "CREATE INDEX IF NOT EXISTS ix_area_energy_stats_processor_id_created_at "
            "ON public.area_energy_stats (processor_id, created_at DESC)"
        ),
    }

    with engine.begin() as conn:
        if not table_exists(conn, "area_energy_stats"):
            raise RuntimeError(
                "Cannot create Energy summary views: public.area_energy_stats "
                "does not exist."
            )

        relations = {
            row.relname: row.relkind
            for row in conn.execute(
                text(
                    """
                    SELECT c.relname, c.relkind
                    FROM pg_class c
                    JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname = 'public'
                      AND c.relname IN (
                          'energy_hourly_summary',
                          'energy_daily_summary'
                      )
                    """
                )
            )
        }

        view_status: dict[str, str] = {}
        for view_name, definition in definitions.items():
            relation_kind = relations.get(view_name)
            if relation_kind is None:
                conn.execute(
                    text(
                        f"CREATE VIEW public.{view_name} AS {definition}"
                    )
                )
                conn.execute(
                    text(
                        f"COMMENT ON VIEW public.{view_name} IS "
                        f"'{POSTGRES_ENERGY_SUMMARY_VIEW_COMMENT}'"
                    )
                )
                view_status[view_name] = "created live view"
            elif relation_kind in {"r", "p", "v", "m"}:
                view_status[view_name] = "already exists; left unchanged"
            else:
                raise RuntimeError(
                    f"Cannot use public.{view_name}: a conflicting database "
                    "object already uses that name."
                )

        for create_index in energy_indexes.values():
            conn.execute(text(create_index))

    with engine.connect() as conn:
        missing_views = [
            name for name in definitions if not table_exists(conn, name)
        ]
        missing_indexes = [
            name for name in energy_indexes if not index_exists(conn, name)
        ]
        if missing_views or missing_indexes:
            raise RuntimeError(
                "Energy summary setup incomplete; "
                f"missing relations: {missing_views or 'none'}; "
                f"missing indexes: {missing_indexes or 'none'}"
            )

        recent_rows = {
            name: conn.execute(
                text(
                    f"SELECT count(*) FROM public.{name} "
                    "WHERE bucket >= now() - INTERVAL '7 days'"
                )
            ).scalar_one()
            for name in definitions
        }

    print("PostgreSQL Energy summary status")
    print("-" * 60)
    for name in definitions:
        print(f"  {name}: OK ({view_status[name]})")
        print(f"    rows queryable in the last 7 days: {recent_rows[name]}")
    print(f"  energy source indexes: {len(energy_indexes)} present")
    print("  TimescaleDB objects: unchanged")
    print("-" * 60)
    print("PostgreSQL Energy summary setup completed.")
    return 0


def apply_space_utilization_only(engine, *, skip_backfill: bool, days: int) -> int:
    """Create and optionally backfill the ordinary PostgreSQL utilization facts."""
    from app.database.timescale_analytics import (
        ensure_space_utilization_daily_fact_table,
        ensure_space_utilization_hourly_fact_table,
        index_exists,
        table_exists,
    )

    with engine.begin() as conn:
        ensure_space_utilization_daily_fact_table(conn)
        ensure_space_utilization_hourly_fact_table(conn)

    daily_rows_populated = 0
    hourly_rows_populated = 0
    if not skip_backfill:
        from app.database.occupancy_utilization_rollup import (
            rollup_space_utilization_daily_facts,
            rollup_space_utilization_hourly_facts,
        )
        SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False)

        with SessionLocal() as db:
            with db.begin():
                daily_rows_populated = rollup_space_utilization_daily_facts(
                    db, days=days, commit=False
                )
                hourly_rows_populated = rollup_space_utilization_hourly_facts(
                    db, days=days, commit=False
                )

    expected_indexes = (
        "ix_space_utilization_daily_fact_date",
        "ix_space_utilization_daily_fact_area_date",
        "ix_space_utilization_daily_fact_floor_date",
        "ix_space_utilization_hourly_fact_bucket",
        "ix_space_utilization_hourly_fact_area_bucket",
        "ix_space_utilization_hourly_fact_floor_bucket",
    )
    with engine.connect() as conn:
        table_status = {
            "space_utilization_daily_fact": table_exists(
                conn, "space_utilization_daily_fact"
            ),
            "space_utilization_hourly_fact": table_exists(
                conn, "space_utilization_hourly_fact"
            ),
        }
        index_status = {name: index_exists(conn, name) for name in expected_indexes}
        row_counts = {
            table: conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one()
            for table, exists in table_status.items()
            if exists
        }

    missing_tables = [name for name, exists in table_status.items() if not exists]
    missing_indexes = [name for name, exists in index_status.items() if not exists]
    if missing_tables or missing_indexes:
        raise RuntimeError(
            "Space Utilization schema setup incomplete; "
            f"missing tables: {missing_tables or 'none'}; "
            f"missing indexes: {missing_indexes or 'none'}"
        )

    print("Space Utilization-only status")
    print("-" * 60)
    for table, exists in table_status.items():
        print(f"  {table}: {'OK' if exists else 'MISSING'}")
        print(f"    rows currently present: {row_counts[table]}")
    print(f"  indexes: {len(expected_indexes)} present")
    if skip_backfill:
        print("  backfill: skipped (--skip-utilization-backfill)")
    else:
        print(f"  daily fact rows populated: {daily_rows_populated}")
        print(f"  hourly fact rows populated: {hourly_rows_populated}")
    print("-" * 60)
    print("Space Utilization-only setup completed.")
    return 0


def main() -> int:
    load_environment()
    args = parse_arguments()

    try:
        database_url = build_database_url(args)
    except Exception as exc:
        print(f"ERROR: Database configuration: {exc}")
        return 1

    # Never print database_url; it contains credentials.
    engine = create_engine(
        database_url,
        pool_pre_ping=True,
        connect_args={"connect_timeout": 5},
    )

    from app.database.timescale_analytics import (
        TimescaleNotAvailableError,
        apply_timescaledb_analytics_foundation,
        get_analytics_status,
        print_analytics_status,
        recreate_continuous_aggregates,
        timescale_extension_available,
    )

    try:
        # Authenticate before attempting any migration operation.
        print("\nChecking PostgreSQL connection...")

        with engine.connect() as conn:
            row = conn.execute(
                text(
                    "SELECT current_database(), current_user, "
                    "current_setting('server_version')"
                )
            ).one()

            print("PASS: PostgreSQL connection successful.")
            print(f"Database: {row[0]}")
            print(f"User: {row[1]}")
            print(f"PostgreSQL version: {row[2]}")

        if args.space_utilization_only:
            print("\nApplying Space Utilization-only schema and backfill...")
            return apply_space_utilization_only(
                engine,
                skip_backfill=args.skip_utilization_backfill,
                days=args.utilization_days,
            )

        if args.energy_summary_only:
            print("\nApplying PostgreSQL Energy summary views...")
            return apply_energy_summary_only(engine)

        # STATUS / VALIDATION: neither path applies the migration.
        if args.status or args.validate_only:
            with engine.connect() as conn:
                if not timescale_extension_available(conn):
                    print(
                        "ERROR: TimescaleDB extension is not available "
                        "on this server."
                    )
                    return 1

                print_analytics_status(get_analytics_status(conn))

            if args.validate_only:
                migrations_dir = str(SCRIPT_DIR)
                if migrations_dir not in sys.path:
                    sys.path.insert(0, migrations_dir)

                import validate_timescale_aggregates

                result = validate_timescale_aggregates.run_validation(engine)
                return result if isinstance(result, int) else 0

            return 0

        # RECREATE: destructive operation, so require explicit confirmation.
        if args.recreate_cas:
            print("\nWARNING: This will drop and recreate continuous aggregates.")
            confirmation = input(
                "Type RECREATE-CAS to confirm this operation: "
            )

            if confirmation != "RECREATE-CAS":
                print("Cancelled. No continuous aggregates were recreated.")
                return 2

            print("Recreating continuous aggregates...")
            status = recreate_continuous_aggregates(
                engine,
                skip_backfill=args.skip_backfill,
            )
            print_analytics_status(status)
            print("Continuous aggregate recreation completed.")
            return 0

        # APPLY: runs your existing Phase 1 migration implementation.
        print("\nApplying TimescaleDB analytics foundation...")
        print("-" * 60)

        status = apply_timescaledb_analytics_foundation(
            engine,
            skip_backfill=args.skip_backfill,
            skip_utilization_backfill=args.skip_utilization_backfill,
            utilization_days=args.utilization_days,
        )

        print_analytics_status(status)
        print("-" * 60)
        print("Migration completed.")
        return 0

    except OperationalError as exc:
        original_error = getattr(exc, "orig", exc)
        print(
            "ERROR: PostgreSQL connection failed. Check the configured "
            "host, port, database, username, and password. "
            f"Database reported: {original_error}"
        )
        return 1
    except TimescaleNotAvailableError as exc:
        print(f"ERROR: {exc}")
        return 1
    except Exception as exc:
        print(f"ERROR: Operation failed: {exc}")
        return 1
    finally:
        engine.dispose()


if __name__ == "__main__":
    sys.exit(main())
