from sqlalchemy import (
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import relationship

from app.database.session import Base


class PPMReminderDismissal(Base):
    __tablename__ = "ppm_reminder_dismissals"

    id = Column(Integer, primary_key=True, index=True)
    schedule_id = Column(
        Integer, ForeignKey("schedules.id", ondelete="CASCADE"), nullable=False
    )
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    reminder_date = Column(Date, nullable=False)
    dismissed_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    schedule = relationship("Schedule")
    user = relationship("User")

    __table_args__ = (
        UniqueConstraint(
            "schedule_id",
            "user_id",
            "reminder_date",
            name="uq_ppm_reminder_dismissals_schedule_user_date",
        ),
        Index("ix_ppm_reminder_dismissals_user_date", "user_id", "reminder_date"),
    )
