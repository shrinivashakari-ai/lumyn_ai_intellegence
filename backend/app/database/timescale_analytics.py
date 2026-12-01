"""
TimescaleDB analytics foundation (Phase 1).

Idempotent helpers for extension setup, hypertable conversion, indexes,
continuous aggregates, refresh policies, and daily/hourly space-utilization facts.

Continuous aggregates include approximated_filler rows so custom-dashboard totals
match the default dashboard, which aggregates all samples in area_energy_stats /
area_occupancy_stats (including energy_logger gap-fill rows).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine

CHUNK_INTERVAL_DAYS = 7

HYPERTABLES: Dict[str, str] = {
    "area_energy_stats": "created_at",
    "area_occupancy_stats": "created_at",
    "occupancy_logs": "event_time",
}

ENERGY_HOURLY_CA = "energy_hourly_summary"
ENERGY_DAILY_CA = "energy_daily_summary"
OCCUPANCY_HOURLY_CA = "occupancy_hourly_summary"
OCCUPANCY_DAILY_CA = "occupancy_daily_summary"
POSTGRES_ENERGY_SUMMARY_VIEW_COMMENT = "lumyn:postgres-energy-summary-fallback:v1"

CONTINUOUS_AGGREGATES = (
    ENERGY_HOURLY_CA,
    ENERGY_DAILY_CA,
    OCCUPANCY_HOURLY_CA,
    OCCUPANCY_DAILY_CA,
)

TIMESCALE_INSTALL_HELP = """
TimescaleDB extension is not available on this PostgreSQL server.

Phase 1 analytics foundation requires TimescaleDB. Install it before running this migration:

  Windows: https://docs.timescale.com/self-hosted/latest/install/installation-windows/
  Linux:   https://docs.timescale.com/self-hosted/latest/install/

After installation, restart PostgreSQL and re-run:
  python migrations/apply_timescaledb_analytics_foundation.py
""".strip()


class TimescaleNotAvailableError(RuntimeError):
    """Raised when TimescaleDB is required but not installed."""


@dataclass
class AnalyticsStatus:
    extension_installed: bool
    hypertables: Dict[str, bool]
    continuous_aggregates: Dict[str, bool]
    fact_table_exists: bool
    hourly_fact_table_exists: bool
    indexes: Dict[str, bool]

    def as_dict(self) -> Dict[str, Any]:
        return {
            "extension_installed": self.extension_installed,
            "hypertables": self.hypertables,
            "continuous_aggregates": self.continuous_aggregates,
            "fact_table_exists": self.fact_table_exists,
            "hourly_fact_table_exists": self.hourly_fact_table_exists,
            "indexes": self.indexes,
        }


def _fetch_scalar(conn: Connection, sql: str, **params: Any) -> Any:
    return conn.execute(text(sql), params).scalar()


def timescale_extension_available(conn: Connection) -> bool:
    return bool(
        _fetch_scalar(
            conn,
            """
            SELECT EXISTS(
                SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb'
            )
            """,
        )
    )


def timescale_extension_installed(conn: Connection) -> bool:
    return bool(
        _fetch_scalar(
            conn,
            """
            SELECT EXISTS(
                SELECT 1 FROM pg_extension WHERE extname = 'timescaledb'
            )
            """,
        )
    )


def require_timescale_available(conn: Connection) -> None:
    if not timescale_extension_available(conn):
        raise TimescaleNotAvailableError(TIMESCALE_INSTALL_HELP)


def ensure_timescale_extension(conn: Connection) -> None:
    require_timescale_available(conn)
    if not timescale_extension_installed(conn):
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS timescaledb"))


def table_exists(conn: Connection, table_name: str) -> bool:
    return bool(
        _fetch_scalar(
            conn,
            """
            SELECT EXISTS(
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = :table_name
            )
            """,
            table_name=table_name,
        )
    )


def index_exists(conn: Connection, index_name: str) -> bool:
    return bool(
        _fetch_scalar(
            conn,
            """
            SELECT EXISTS(
                SELECT 1 FROM pg_indexes
                WHERE schemaname = 'public' AND indexname = :index_name
            )
            """,
            index_name=index_name,
        )
    )


def is_hypertable(conn: Connection, table_name: str) -> bool:
    if not table_exists(conn, table_name):
        return False
    return bool(
        _fetch_scalar(
            conn,
            """
            SELECT EXISTS(
                SELECT 1 FROM timescaledb_information.hypertables
                WHERE hypertable_schema = 'public'
                  AND hypertable_name = :table_name
            )
            """,
            table_name=table_name,
        )
    )


def continuous_aggregate_exists(conn: Connection, view_name: str) -> bool:
    return bool(
        _fetch_scalar(
            conn,
            """
            SELECT EXISTS(
                SELECT 1 FROM timescaledb_information.continuous_aggregates
                WHERE view_schema = 'public' AND view_name = :view_name
            )
            """,
            view_name=view_name,
        )
    )


def refresh_policy_exists(conn: Connection, view_name: str) -> bool:
    return bool(
        _fetch_scalar(
            conn,
            """
            SELECT EXISTS(
                SELECT 1 FROM timescaledb_information.jobs j
                JOIN timescaledb_information.continuous_aggregates ca
                  ON j.hypertable_schema = ca.materialization_hypertable_schema
                 AND j.hypertable_name = ca.materialization_hypertable_name
                WHERE ca.view_schema = 'public'
                  AND ca.view_name = :view_name
                  AND j.proc_name = 'policy_refresh_continuous_aggregate'
            )
            """,
            view_name=view_name,
        )
    )


def primary_key_columns(conn: Connection, table_name: str) -> List[str]:
    rows = conn.execute(
        text(
            """
            SELECT a.attname
            FROM pg_index i
            JOIN pg_attribute a
              ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
            JOIN pg_class c ON c.oid = i.indrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE i.indisprimary
              AND n.nspname = 'public'
              AND c.relname = :table_name
            ORDER BY array_position(i.indkey::smallint[], a.attnum::smallint)
            """
        ),
        {"table_name": table_name},
    ).fetchall()
    return [row[0] for row in rows]


def _null_count(conn: Connection, table_name: str, column_name: str) -> int:
    return int(
        _fetch_scalar(
            conn,
            f"SELECT COUNT(*) FROM {table_name} WHERE {column_name} IS NULL",
        )
        or 0
    )


def _backfill_created_at(conn: Connection, table_name: str) -> int:
    result = conn.execute(
        text(
            f"""
            UPDATE {table_name}
            SET created_at = (created_date::timestamp AT TIME ZONE 'UTC')
            WHERE created_at IS NULL AND created_date IS NOT NULL
            """
        )
    )
    return result.rowcount or 0


def _convert_area_occupancy_created_at_to_timestamptz(conn: Connection) -> None:
    col_type = _fetch_scalar(
        conn,
        """
        SELECT data_type
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'area_occupancy_stats'
          AND column_name = 'created_at'
        """,
    )
    if col_type and "without time zone" in str(col_type).lower():
        conn.execute(
            text(
                """
                ALTER TABLE area_occupancy_stats
                ALTER COLUMN created_at TYPE TIMESTAMPTZ
                USING created_at AT TIME ZONE 'UTC'
                """
            )
        )


def _backfill_occupancy_log_event_time(conn: Connection) -> int:
    result = conn.execute(
        text(
            """
            UPDATE occupancy_logs
            SET event_time = (event_date + time)::timestamp
            WHERE event_time IS NULL
              AND event_date IS NOT NULL
              AND time IS NOT NULL
            """
        )
    )
    return result.rowcount or 0


def _ensure_composite_primary_key(
    conn: Connection, table_name: str, time_column: str
) -> None:
    pk_cols = primary_key_columns(conn, table_name)
    desired = ["id", time_column]
    if pk_cols == desired:
        return
    if pk_cols and pk_cols != ["id"]:
        raise RuntimeError(
            f"Unexpected primary key on {table_name}: {pk_cols}. "
            f"Manual intervention required before hypertable conversion."
        )
    conn.execute(text(f"ALTER TABLE {table_name} DROP CONSTRAINT IF EXISTS {table_name}_pkey"))
    conn.execute(
        text(f"ALTER TABLE {table_name} ADD PRIMARY KEY (id, {time_column})")
    )


def convert_table_to_hypertable(
    conn: Connection, table_name: str, time_column: str
) -> None:
    if is_hypertable(conn, table_name):
        return
    if not table_exists(conn, table_name):
        raise RuntimeError(f"Table {table_name} does not exist.")

    if table_name in ("area_energy_stats", "area_occupancy_stats"):
        nulls = _null_count(conn, table_name, "created_at")
        if nulls:
            backfilled = _backfill_created_at(conn, table_name)
            nulls = _null_count(conn, table_name, "created_at")
            if nulls:
                raise RuntimeError(
                    f"{table_name} has {nulls} rows with NULL created_at "
                    f"(backfilled {backfilled}). Fix data before hypertable conversion."
                )
        if table_name == "area_occupancy_stats":
            _convert_area_occupancy_created_at_to_timestamptz(conn)

    if table_name == "occupancy_logs":
        nulls = _null_count(conn, table_name, "event_time")
        if nulls:
            backfilled = _backfill_occupancy_log_event_time(conn)
            nulls = _null_count(conn, table_name, "event_time")
            if nulls:
                raise RuntimeError(
                    f"occupancy_logs has {nulls} rows with NULL event_time "
                    f"(backfilled {backfilled}). Cannot convert to hypertable without "
                    "resolving these rows. No rows were deleted."
                )

    _ensure_composite_primary_key(conn, table_name, time_column)
    if table_name not in HYPERTABLES:
        raise ValueError(f"Invalid hypertable name: {table_name}")
    conn.execute(
        text(
            f"""
            SELECT create_hypertable(
                '{table_name}',
                '{time_column}',
                chunk_time_interval => INTERVAL '7 days',
                migrate_data => TRUE,
                if_not_exists => TRUE
            )
            """
        )
    )


def ensure_analytics_indexes(conn: Connection) -> None:
    statements = [
        (
            "ix_area_energy_stats_area_id_created_at",
            "CREATE INDEX IF NOT EXISTS ix_area_energy_stats_area_id_created_at "
            "ON area_energy_stats (area_id, created_at DESC)",
        ),
        (
            "ix_area_energy_stats_processor_id_created_at",
            "CREATE INDEX IF NOT EXISTS ix_area_energy_stats_processor_id_created_at "
            "ON area_energy_stats (processor_id, created_at DESC)",
        ),
        (
            "ix_area_occupancy_stats_area_id_created_at",
            "CREATE INDEX IF NOT EXISTS ix_area_occupancy_stats_area_id_created_at "
            "ON area_occupancy_stats (area_id, created_at DESC)",
        ),
        (
            "ix_area_occupancy_stats_processor_id_created_at",
            "CREATE INDEX IF NOT EXISTS ix_area_occupancy_stats_processor_id_created_at "
            "ON area_occupancy_stats (processor_id, created_at DESC)",
        ),
        (
            "ix_occupancy_logs_area_id_event_time",
            "CREATE INDEX IF NOT EXISTS ix_occupancy_logs_area_id_event_time "
            "ON occupancy_logs (area_id, event_time DESC)",
        ),
        (
            "ix_occupancy_logs_floor_id_event_time",
            "CREATE INDEX IF NOT EXISTS ix_occupancy_logs_floor_id_event_time "
            "ON occupancy_logs (floor_id, event_time DESC)",
        ),
        (
            "ix_occupancy_logs_area_status_event_time",
            "CREATE INDEX IF NOT EXISTS ix_occupancy_logs_area_status_event_time "
            "ON occupancy_logs (area_id, occupation_status, event_time DESC)",
        ),
        (
            "ix_areas_floor_id",
            "CREATE INDEX IF NOT EXISTS ix_areas_floor_id ON areas (floor_id)",
        ),
        (
            "ix_areas_processor_id",
            "CREATE INDEX IF NOT EXISTS ix_areas_processor_id ON areas (processor_id)",
        ),
        (
            "ix_area_group_mappings_group_area",
            "CREATE INDEX IF NOT EXISTS ix_area_group_mappings_group_area "
            "ON area_group_mappings (group_id, area_id)",
        ),
        (
            "ix_area_group_mappings_area_group",
            "CREATE INDEX IF NOT EXISTS ix_area_group_mappings_area_group "
            "ON area_group_mappings (area_id, group_id)",
        ),
    ]
    for _, sql in statements:
        conn.execute(text(sql))


def ensure_space_utilization_daily_fact_table(conn: Connection) -> None:
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS space_utilization_daily_fact (
                id BIGSERIAL PRIMARY KEY,
                date DATE NOT NULL,
                area_id INTEGER NOT NULL,
                floor_id INTEGER,
                processor_id INTEGER,
                occupied_seconds BIGINT NOT NULL DEFAULT 0,
                available_seconds BIGINT NOT NULL DEFAULT 0,
                event_count INTEGER NOT NULL DEFAULT 0,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT uq_space_utilization_daily_fact_date_area UNIQUE (date, area_id)
            )
            """
        )
    )
    ensure_analytics_indexes_fact_only(conn)


def ensure_space_utilization_hourly_fact_table(conn: Connection) -> None:
    conn.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS space_utilization_hourly_fact (
                id BIGSERIAL PRIMARY KEY,
                bucket TIMESTAMPTZ NOT NULL,
                area_id INTEGER NOT NULL,
                floor_id INTEGER,
                processor_id INTEGER,
                occupied_seconds BIGINT NOT NULL DEFAULT 0,
                available_seconds BIGINT NOT NULL DEFAULT 0,
                event_count INTEGER NOT NULL DEFAULT 0,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT uq_space_utilization_hourly_fact_bucket_area
                    UNIQUE (bucket, area_id)
            )
            """
        )
    )
    for _, sql in (
        (
            "ix_space_utilization_hourly_fact_bucket",
            "CREATE INDEX IF NOT EXISTS ix_space_utilization_hourly_fact_bucket "
            "ON space_utilization_hourly_fact (bucket)",
        ),
        (
            "ix_space_utilization_hourly_fact_area_bucket",
            "CREATE INDEX IF NOT EXISTS ix_space_utilization_hourly_fact_area_bucket "
            "ON space_utilization_hourly_fact (area_id, bucket)",
        ),
        (
            "ix_space_utilization_hourly_fact_floor_bucket",
            "CREATE INDEX IF NOT EXISTS ix_space_utilization_hourly_fact_floor_bucket "
            "ON space_utilization_hourly_fact (floor_id, bucket)",
        ),
    ):
        conn.execute(text(sql))


def ensure_analytics_indexes_fact_only(conn: Connection) -> None:
    for _, sql in (
        (
            "ix_space_utilization_daily_fact_date",
            "CREATE INDEX IF NOT EXISTS ix_space_utilization_daily_fact_date "
            "ON space_utilization_daily_fact (date)",
        ),
        (
            "ix_space_utilization_daily_fact_area_date",
            "CREATE INDEX IF NOT EXISTS ix_space_utilization_daily_fact_area_date "
            "ON space_utilization_daily_fact (area_id, date)",
        ),
        (
            "ix_space_utilization_daily_fact_floor_date",
            "CREATE INDEX IF NOT EXISTS ix_space_utilization_daily_fact_floor_date "
            "ON space_utilization_daily_fact (floor_id, date)",
        ),
    ):
        conn.execute(text(sql))


def _create_continuous_aggregate(conn: Connection, view_name: str, select_sql: str) -> None:
    if continuous_aggregate_exists(conn, view_name):
        return
    conn.execute(text(f"CREATE MATERIALIZED VIEW {view_name} WITH (timescaledb.continuous) AS {select_sql} WITH NO DATA"))
    index_name = f"ix_{view_name}_area_bucket"
    if not index_exists(conn, index_name):
        conn.execute(
            text(
                f"CREATE INDEX {index_name} ON {view_name} (area_id, bucket DESC)"
            )
        )


def drop_continuous_aggregate(conn: Connection, view_name: str) -> None:
    """Drop a continuous aggregate and its refresh policy (CASCADE)."""
    if view_name not in CONTINUOUS_AGGREGATES:
        raise ValueError(f"Invalid continuous aggregate: {view_name}")
    if not continuous_aggregate_exists(conn, view_name):
        return
    try:
        with conn.begin_nested():
            conn.execute(
                text(
                    f"SELECT remove_continuous_aggregate_policy('{view_name}', if_exists => true)"
                )
            )
    except Exception as exc:
        if "does not exist" not in str(exc).lower():
            raise
    conn.execute(text(f"DROP MATERIALIZED VIEW IF EXISTS {view_name} CASCADE"))


def drop_all_continuous_aggregates(conn: Connection) -> None:
    # Drop daily before hourly so dependent refresh policies clear cleanly.
    for view_name in (
        ENERGY_DAILY_CA,
        OCCUPANCY_DAILY_CA,
        ENERGY_HOURLY_CA,
        OCCUPANCY_HOURLY_CA,
    ):
        drop_continuous_aggregate(conn, view_name)


def drop_postgres_energy_summary_fallback_views(conn: Connection) -> None:
    """Remove only the marked PostgreSQL fallback views before Timescale promotion."""
    for view_name in (ENERGY_DAILY_CA, ENERGY_HOURLY_CA):
        comment = _fetch_scalar(
            conn,
            """
            SELECT obj_description(c.oid, 'pg_class')
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = :view_name
              AND c.relkind = 'v'
            """,
            view_name=view_name,
        )
        if comment == POSTGRES_ENERGY_SUMMARY_VIEW_COMMENT:
            conn.execute(text(f"DROP VIEW public.{view_name}"))


def ensure_energy_continuous_aggregates(conn: Connection) -> None:
    _create_continuous_aggregate(
        conn,
        ENERGY_HOURLY_CA,
        """
        SELECT
            time_bucket('1 hour', created_at) AS bucket,
            area_id,
            processor_id,
            SUM("energy_consumed_in_Wh") AS total_energy_consumed,
            SUM("energy_saved_in_Wh") AS total_energy_saved,
            AVG(instantaneous_power) AS avg_power,
            MAX(instantaneous_max_power) AS peak_power,
            COUNT(*) AS sample_count
        FROM area_energy_stats
        GROUP BY bucket, area_id, processor_id
        """,
    )
    _create_continuous_aggregate(
        conn,
        ENERGY_DAILY_CA,
        """
        SELECT
            time_bucket('1 day', created_at) AS bucket,
            area_id,
            processor_id,
            SUM("energy_consumed_in_Wh") AS total_energy_consumed,
            SUM("energy_saved_in_Wh") AS total_energy_saved,
            AVG(instantaneous_power) AS avg_power,
            MAX(instantaneous_max_power) AS peak_power,
            COUNT(*) AS sample_count
        FROM area_energy_stats
        GROUP BY bucket, area_id, processor_id
        """,
    )


def ensure_occupancy_sample_continuous_aggregates(conn: Connection) -> None:
    _create_continuous_aggregate(
        conn,
        OCCUPANCY_HOURLY_CA,
        """
        SELECT
            time_bucket('1 hour', created_at) AS bucket,
            area_id,
            processor_id,
            COUNT(*) FILTER (WHERE occupancy_status ILIKE 'occupied') AS occupied_samples,
            COUNT(*) FILTER (WHERE occupancy_status ILIKE 'unoccupied') AS empty_samples,
            COUNT(*) AS total_samples
        FROM area_occupancy_stats
        GROUP BY bucket, area_id, processor_id
        """,
    )
    _create_continuous_aggregate(
        conn,
        OCCUPANCY_DAILY_CA,
        """
        SELECT
            time_bucket('1 day', created_at) AS bucket,
            area_id,
            processor_id,
            COUNT(*) FILTER (WHERE occupancy_status ILIKE 'occupied') AS occupied_samples,
            COUNT(*) FILTER (WHERE occupancy_status ILIKE 'unoccupied') AS empty_samples,
            COUNT(*) AS total_samples
        FROM area_occupancy_stats
        GROUP BY bucket, area_id, processor_id
        """,
    )


def recreate_continuous_aggregates(
    engine: Engine,
    *,
    skip_backfill: bool = False,
) -> AnalyticsStatus:
    """
    Drop and recreate energy/occupancy continuous aggregates so definition
    changes (e.g. including approximated_filler rows) take effect.
    """
    with engine.begin() as conn:
        require_timescale_available(conn)
        drop_postgres_energy_summary_fallback_views(conn)
        drop_all_continuous_aggregates(conn)
        ensure_energy_continuous_aggregates(conn)
        ensure_occupancy_sample_continuous_aggregates(conn)
        ensure_refresh_policies(conn)

    if not skip_backfill:
        with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            refresh_all_continuous_aggregates(conn)

    with engine.connect() as conn:
        return get_analytics_status(conn)


def _add_refresh_policy(
    conn: Connection,
    view_name: str,
    *,
    start_offset: str,
    end_offset: str,
    schedule_interval: str,
) -> None:
    if refresh_policy_exists(conn, view_name):
        return
    if view_name not in CONTINUOUS_AGGREGATES:
        raise ValueError(f"Invalid continuous aggregate: {view_name}")
    # Use a savepoint so a duplicate-policy error does not abort the outer transaction.
    try:
        with conn.begin_nested():
            conn.execute(
                text(
                    f"""
                    SELECT add_continuous_aggregate_policy(
                        '{view_name}',
                        start_offset => INTERVAL '{start_offset}',
                        end_offset => INTERVAL '{end_offset}',
                        schedule_interval => INTERVAL '{schedule_interval}'
                    )
                    """
                )
            )
    except Exception as exc:
        if "already exists" in str(exc).lower():
            return
        raise


def ensure_refresh_policies(conn: Connection) -> None:
    policies = [
        (ENERGY_HOURLY_CA, "3 hours", "1 hour", "30 minutes"),
        (ENERGY_DAILY_CA, "3 days", "1 day", "6 hours"),
        (OCCUPANCY_HOURLY_CA, "3 hours", "1 hour", "30 minutes"),
        (OCCUPANCY_DAILY_CA, "3 days", "1 day", "6 hours"),
    ]
    for view_name, start_offset, end_offset, schedule_interval in policies:
        if continuous_aggregate_exists(conn, view_name):
            _add_refresh_policy(
                conn,
                view_name,
                start_offset=start_offset,
                end_offset=end_offset,
                schedule_interval=schedule_interval,
            )


def refresh_all_continuous_aggregates(conn: Connection) -> None:
    for view_name in CONTINUOUS_AGGREGATES:
        if continuous_aggregate_exists(conn, view_name):
            conn.execute(
                text(f"CALL refresh_continuous_aggregate('{view_name}', NULL, NULL)")
            )


def get_analytics_status(conn: Connection) -> AnalyticsStatus:
    hypertables = {name: is_hypertable(conn, name) for name in HYPERTABLES}
    continuous = {
        name: continuous_aggregate_exists(conn, name) for name in CONTINUOUS_AGGREGATES
    }
    index_names = [
        "ix_area_energy_stats_area_id_created_at",
        "ix_area_energy_stats_processor_id_created_at",
        "ix_area_occupancy_stats_area_id_created_at",
        "ix_area_occupancy_stats_processor_id_created_at",
        "ix_occupancy_logs_area_id_event_time",
        "ix_occupancy_logs_floor_id_event_time",
        "ix_occupancy_logs_area_status_event_time",
        "ix_areas_floor_id",
        "ix_areas_processor_id",
        "ix_area_group_mappings_group_area",
        "ix_area_group_mappings_area_group",
        "ix_space_utilization_daily_fact_date",
        "ix_space_utilization_daily_fact_area_date",
        "ix_space_utilization_daily_fact_floor_date",
        "ix_space_utilization_hourly_fact_bucket",
        "ix_space_utilization_hourly_fact_area_bucket",
        "ix_space_utilization_hourly_fact_floor_bucket",
    ]
    indexes = {name: index_exists(conn, name) for name in index_names}
    return AnalyticsStatus(
        extension_installed=timescale_extension_installed(conn),
        hypertables=hypertables,
        continuous_aggregates=continuous,
        fact_table_exists=table_exists(conn, "space_utilization_daily_fact"),
        hourly_fact_table_exists=table_exists(conn, "space_utilization_hourly_fact"),
        indexes=indexes,
    )


def apply_timescaledb_analytics_foundation(
    engine: Engine,
    *,
    skip_backfill: bool = False,
    skip_utilization_backfill: bool = False,
    utilization_days: int = 7,
) -> AnalyticsStatus:
    """
    Apply full Phase 1 analytics foundation in order.
    Raises TimescaleNotAvailableError if extension cannot be installed.
    """
    with engine.connect() as conn:
        require_timescale_available(conn)
        ensure_timescale_extension(conn)
        conn.commit()

    with engine.begin() as conn:
        drop_postgres_energy_summary_fallback_views(conn)
        for table_name, time_column in HYPERTABLES.items():
            convert_table_to_hypertable(conn, table_name, time_column)
        ensure_analytics_indexes(conn)
        ensure_space_utilization_daily_fact_table(conn)
        ensure_space_utilization_hourly_fact_table(conn)
        ensure_energy_continuous_aggregates(conn)
        ensure_occupancy_sample_continuous_aggregates(conn)
        ensure_refresh_policies(conn)

    # Timescale forbids refresh_continuous_aggregate inside a transaction block.
    if not skip_backfill:
        with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            refresh_all_continuous_aggregates(conn)

    if not skip_utilization_backfill:
        from app.database.occupancy_utilization_rollup import (
            rollup_space_utilization_daily_facts,
            rollup_space_utilization_hourly_facts,
        )
        from app.database.session import SessionLocal

        db = SessionLocal()
        try:
            rollup_space_utilization_daily_facts(
                db, days=utilization_days, commit=True
            )
            rollup_space_utilization_hourly_facts(
                db, days=utilization_days, commit=True
            )
        finally:
            db.close()

    with engine.connect() as conn:
        return get_analytics_status(conn)


def print_analytics_status(status: AnalyticsStatus) -> None:
    print("Timescale analytics status")
    print("-" * 60)
    print(f"  extension_installed: {status.extension_installed}")
    print("  hypertables:")
    for name, ok in status.hypertables.items():
        print(f"    {name}: {'OK' if ok else 'MISSING'}")
    print("  continuous_aggregates:")
    for name, ok in status.continuous_aggregates.items():
        print(f"    {name}: {'OK' if ok else 'MISSING'}")
    print(f"  space_utilization_daily_fact: {'OK' if status.fact_table_exists else 'MISSING'}")
    print(
        "  space_utilization_hourly_fact: "
        f"{'OK' if status.hourly_fact_table_exists else 'MISSING'}"
    )
    missing_indexes = [k for k, v in status.indexes.items() if not v]
    if missing_indexes:
        print(f"  missing_indexes: {', '.join(missing_indexes)}")
    else:
        print("  indexes: all present")
