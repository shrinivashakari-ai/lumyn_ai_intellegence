from sqlalchemy import Column, DateTime, ForeignKey, Index, Integer, JSON, String, Text, func

from app.database.session import Base


class IntelligenceInteractionLog(Base):
    __tablename__ = "intelligence_interaction_logs"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    question = Column(Text, nullable=False)
    answer = Column(Text, nullable=False)
    intent = Column(String(80), nullable=False)
    floor_ids = Column(JSON, nullable=False, default=list)
    query_history = Column(JSON, nullable=False, default=dict)
    captured_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        Index("ix_intelligence_logs_created_at", "created_at"),
        Index("ix_intelligence_logs_user_created", "user_id", "created_at"),
    )
