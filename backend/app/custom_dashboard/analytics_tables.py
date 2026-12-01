"""SQLAlchemy Table mappings for Phase 1 analytics facts (read-only)."""

from __future__ import annotations

from sqlalchemy import BigInteger, Column, Date, DateTime, Float, Integer, MetaData, Table

analytics_metadata = MetaData()

energy_hourly_summary = Table(
    "energy_hourly_summary",
    analytics_metadata,
    Column("bucket", DateTime(timezone=True), primary_key=True),
    Column("area_id", Integer, primary_key=True),
    Column("processor_id", Integer, primary_key=True),
    Column("total_energy_consumed", Float),
    Column("total_energy_saved", Float),
    Column("avg_power", Float),
    Column("peak_power", Float),
    Column("sample_count", Integer),
)

energy_daily_summary = Table(
    "energy_daily_summary",
    analytics_metadata,
    Column("bucket", DateTime(timezone=True), primary_key=True),
    Column("area_id", Integer, primary_key=True),
    Column("processor_id", Integer, primary_key=True),
    Column("total_energy_consumed", Float),
    Column("total_energy_saved", Float),
    Column("avg_power", Float),
    Column("peak_power", Float),
    Column("sample_count", Integer),
)

occupancy_hourly_summary = Table(
    "occupancy_hourly_summary",
    analytics_metadata,
    Column("bucket", DateTime(timezone=True), primary_key=True),
    Column("area_id", Integer, primary_key=True),
    Column("processor_id", Integer, primary_key=True),
    Column("occupied_samples", Integer),
    Column("empty_samples", Integer),
    Column("total_samples", Integer),
)

occupancy_daily_summary = Table(
    "occupancy_daily_summary",
    analytics_metadata,
    Column("bucket", DateTime(timezone=True), primary_key=True),
    Column("area_id", Integer, primary_key=True),
    Column("processor_id", Integer, primary_key=True),
    Column("occupied_samples", Integer),
    Column("empty_samples", Integer),
    Column("total_samples", Integer),
)

space_utilization_daily_fact = Table(
    "space_utilization_daily_fact",
    analytics_metadata,
    Column("id", BigInteger, primary_key=True),
    Column("date", Date),
    Column("area_id", Integer),
    Column("floor_id", Integer),
    Column("processor_id", Integer),
    Column("occupied_seconds", BigInteger),
    Column("available_seconds", BigInteger),
    Column("event_count", Integer),
    Column("created_at", DateTime(timezone=True)),
    Column("updated_at", DateTime(timezone=True)),
)

space_utilization_hourly_fact = Table(
    "space_utilization_hourly_fact",
    analytics_metadata,
    Column("id", BigInteger, primary_key=True),
    Column("bucket", DateTime(timezone=True)),
    Column("area_id", Integer),
    Column("floor_id", Integer),
    Column("processor_id", Integer),
    Column("occupied_seconds", BigInteger),
    Column("available_seconds", BigInteger),
    Column("event_count", Integer),
    Column("created_at", DateTime(timezone=True)),
    Column("updated_at", DateTime(timezone=True)),
)

ANALYTICS_TABLES: dict[str, Table] = {
    "energy_hourly_summary": energy_hourly_summary,
    "energy_daily_summary": energy_daily_summary,
    "occupancy_hourly_summary": occupancy_hourly_summary,
    "occupancy_daily_summary": occupancy_daily_summary,
    "space_utilization_daily_fact": space_utilization_daily_fact,
    "space_utilization_hourly_fact": space_utilization_hourly_fact,
}

RAW_HYPERTABLES = frozenset(
    {
        "area_energy_stats",
        "area_occupancy_stats",
        "occupancy_logs",
    }
)
