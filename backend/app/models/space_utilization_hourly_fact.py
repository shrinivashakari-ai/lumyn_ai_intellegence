"""Hourly occupancy-duration facts for custom space heatmaps."""

from sqlalchemy import (
    BigInteger,
    Column,
    DateTime,
    Index,
    Integer,
    UniqueConstraint,
    func,
)

from app.database.session import Base


class SpaceUtilizationHourlyFact(Base):
    __tablename__ = "space_utilization_hourly_fact"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    bucket = Column(DateTime(timezone=True), nullable=False)
    area_id = Column(Integer, nullable=False)
    floor_id = Column(Integer, nullable=True)
    processor_id = Column(Integer, nullable=True)
    occupied_seconds = Column(BigInteger, nullable=False, default=0)
    available_seconds = Column(BigInteger, nullable=False, default=0)
    event_count = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    __table_args__ = (
        UniqueConstraint(
            "bucket",
            "area_id",
            name="uq_space_utilization_hourly_fact_bucket_area",
        ),
        Index("ix_space_utilization_hourly_fact_bucket", "bucket"),
        Index("ix_space_utilization_hourly_fact_area_bucket", "area_id", "bucket"),
        Index("ix_space_utilization_hourly_fact_floor_bucket", "floor_id", "bucket"),
    )
