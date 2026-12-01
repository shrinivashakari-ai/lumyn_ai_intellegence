from sqlalchemy import (
    Boolean,
    Column,
    ForeignKey,
    Integer,
    String,
    TIMESTAMP,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from sqlalchemy.types import JSON

from app.database.session import Base


class DashboardDataset(Base):
    __tablename__ = "dashboard_dataset"
    __table_args__ = (UniqueConstraint("key", name="uq_dashboard_dataset_key"),)

    id = Column(Integer, primary_key=True, index=True)
    key = Column(String(64), nullable=False)
    display_name = Column(String(128), nullable=False)
    description = Column(String(512), nullable=True)
    enabled = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    updated_at = Column(
        TIMESTAMP(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
    )

    metrics = relationship(
        "DashboardMetric",
        back_populates="dataset",
        cascade="all, delete-orphan",
    )
    dimensions = relationship(
        "DashboardDimension",
        back_populates="dataset",
        cascade="all, delete-orphan",
    )


class DashboardMetric(Base):
    __tablename__ = "dashboard_metric"
    __table_args__ = (
        UniqueConstraint("dataset_id", "key", name="uq_dashboard_metric_dataset_key"),
    )

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(
        Integer,
        ForeignKey("dashboard_dataset.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    key = Column(String(64), nullable=False)
    display_name = Column(String(128), nullable=False)
    internal_column = Column(String(128), nullable=True)
    value_type = Column(String(32), nullable=False, default="number")
    unit = Column(String(32), nullable=True)
    allowed_aggregations = Column(JSON, nullable=False, default=list)
    default_aggregation = Column(String(32), nullable=True)
    calculation_config = Column(JSON, nullable=True)
    enabled = Column(Boolean, nullable=False, default=True, server_default="true")

    dataset = relationship("DashboardDataset", back_populates="metrics")


class DashboardDimension(Base):
    __tablename__ = "dashboard_dimension"
    __table_args__ = (
        UniqueConstraint("dataset_id", "key", name="uq_dashboard_dimension_dataset_key"),
    )

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(
        Integer,
        ForeignKey("dashboard_dataset.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    key = Column(String(64), nullable=False)
    display_name = Column(String(128), nullable=False)
    dimension_type = Column(String(32), nullable=False)
    join_config = Column(JSON, nullable=True)
    enabled = Column(Boolean, nullable=False, default=True, server_default="true")

    dataset = relationship("DashboardDataset", back_populates="dimensions")
