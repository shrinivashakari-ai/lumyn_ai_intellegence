from sqlalchemy import (
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)

from app.database.session import Base


class MaintenanceSchedule(Base):
    __tablename__ = "maintenance_schedules"
    __table_args__ = (
        UniqueConstraint(
            "series_id",
            "occurrence_number",
            name="uq_maintenance_series_occurrence",
        ),
        Index("ix_maintenance_schedule_status_date", "status", "scheduled_date"),
    )

    id = Column(Integer, primary_key=True)
    series_id = Column(String(32), nullable=False, index=True)
    occurrence_number = Column(Integer, nullable=False, default=1)
    site_name = Column(String(160), nullable=False)
    site_details = Column(Text, nullable=True)
    service_provider = Column(String(160), nullable=False)
    service_provider_contact_name = Column(String(160), nullable=True)
    service_provider_contact_email = Column(String(254), nullable=False)
    scheduled_date = Column(Date, nullable=False)
    maintenance_type = Column(String(160), nullable=False)
    site_timezone = Column(String(64), nullable=False)
    recurrence = Column(String(16), nullable=False, default="quarterly")
    status = Column(String(16), nullable=False, default="planned")
    confirmation_status = Column(String(16), nullable=False, default="pending")
    confirmed_at = Column(DateTime(timezone=True), nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    last_completed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class MaintenanceReminder(Base):
    __tablename__ = "maintenance_reminders"
    __table_args__ = (
        UniqueConstraint(
            "schedule_id",
            "user_id",
            "reminder_date",
            name="uq_maintenance_reminder_schedule_user_date",
        ),
        Index("ix_maintenance_reminders_user_date", "user_id", "reminder_date"),
    )

    id = Column(Integer, primary_key=True)
    schedule_id = Column(
        Integer, ForeignKey("maintenance_schedules.id", ondelete="CASCADE"), nullable=False
    )
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    reminder_date = Column(Date, nullable=False)
    generated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    dismissed_at = Column(DateTime(timezone=True), nullable=True)


class MaintenanceEmailDelivery(Base):
    __tablename__ = "maintenance_email_deliveries"
    __table_args__ = (
        UniqueConstraint(
            "schedule_id",
            "user_id",
            name="uq_maintenance_email_schedule_user",
        ),
    )

    id = Column(Integer, primary_key=True)
    schedule_id = Column(
        Integer, ForeignKey("maintenance_schedules.id", ondelete="CASCADE"), nullable=False
    )
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    recipient = Column(String(254), nullable=False)
    status = Column(String(32), nullable=False)
    attempted_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    error_detail = Column(String(240), nullable=True)


class MaintenanceEvent(Base):
    __tablename__ = "maintenance_events"

    id = Column(Integer, primary_key=True)
    schedule_id = Column(
        Integer, ForeignKey("maintenance_schedules.id", ondelete="CASCADE"), nullable=False
    )
    actor_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    event_type = Column(String(32), nullable=False)
    details = Column(Text, nullable=False, default="{}")
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
