from sqlalchemy import (
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    func,
)

from app.database.session import Base


class AlertAcknowledgement(Base):
    __tablename__ = "alert_acknowledgements"

    alert_ref = Column(String(160), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    acknowledged_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class AlertUserAction(Base):
    __tablename__ = "alert_user_actions"

    id = Column(Integer, primary_key=True)
    alert_ref = Column(String(160), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    action = Column(String(32), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("alert_ref", "user_id", "action", name="uq_alert_user_action"),
        Index("ix_alert_user_actions_user_created", "user_id", "created_at"),
    )


class AlertWorkflowEvent(Base):
    __tablename__ = "alert_workflow_events"

    id = Column(Integer, primary_key=True)
    alert_ref = Column(String(160), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    event_type = Column(String(32), nullable=False)
    details = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (Index("ix_alert_workflow_events_ref_created", "alert_ref", "created_at"),)


class AlertComplaint(Base):
    __tablename__ = "alert_complaints"

    id = Column(Integer, primary_key=True)
    reference = Column(String(40), nullable=False, unique=True, index=True)
    alert_ref = Column(String(160), nullable=False, index=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    floor_id = Column(Integer, ForeignKey("floors.id", ondelete="SET NULL"), nullable=True)
    area_id = Column(Integer, ForeignKey("areas.id", ondelete="SET NULL"), nullable=True)
    alert_snapshot = Column(JSON, nullable=False)
    description = Column(Text, nullable=False)
    priority = Column(String(16), nullable=False)
    status = Column(String(24), nullable=False, default="open")
    assigned_technician = Column(String(160), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )
