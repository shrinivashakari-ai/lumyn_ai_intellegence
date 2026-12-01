from sqlalchemy import (
    BigInteger,
    Column,
    Date,
    DateTime,
    Index,
    Integer,
    UniqueConstraint,
    func,
)

from app.database.session import Base


class SpaceUtilizationDailyFact(Base):
    """
    Accurate daily space-utilization analytics fact.
    Populated by occupancy_utilization_rollup.py (not a Timescale continuous aggregate).
    """

    __tablename__ = "space_utilization_daily_fact"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    date = Column(Date, nullable=False)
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
        UniqueConstraint("date", "area_id", name="uq_space_utilization_daily_fact_date_area"),
        Index("ix_space_utilization_daily_fact_date", "date"),
        Index("ix_space_utilization_daily_fact_area_date", "area_id", "date"),
        Index("ix_space_utilization_daily_fact_floor_date", "floor_id", "date"),
    )
