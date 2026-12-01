"""User custom dashboard persistence (Phase 5 + Phase 6 governance)."""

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

from app.custom_dashboard.governance_constants import VISIBILITY_PRIVATE
from app.database.session import Base


class Dashboard(Base):
    """User-owned or organization custom dashboard container."""

    __tablename__ = "dashboard"
    __table_args__ = (
        UniqueConstraint(
            "owner_user_id",
            "variant_slug",
            "slug",
            name="uq_dashboard_owner_variant_slug",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(128), nullable=False)
    description = Column(String(512), nullable=True)
    owner_user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_by_user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    dashboard_type = Column(String(32), nullable=False, index=True)
    variant_slug = Column(String(32), nullable=False, default="customized", server_default="customized")
    slug = Column(String(64), nullable=False, default="default", server_default="default", index=True)
    visibility = Column(
        String(16),
        nullable=False,
        default=VISIBILITY_PRIVATE,
        server_default=VISIBILITY_PRIVATE,
        index=True,
    )
    is_template = Column(Boolean, nullable=False, default=False, server_default="false")
    is_default_template = Column(Boolean, nullable=False, default=False, server_default="false")
    shared_scope_type = Column(String(32), nullable=True)
    shared_scope_id = Column(Integer, nullable=True)
    cloned_from_template_id = Column(
        Integer,
        ForeignKey("dashboard.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    enabled = Column(Boolean, nullable=False, default=True, server_default="true")
    deleted_at = Column(TIMESTAMP(timezone=True), nullable=True, index=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    updated_at = Column(
        TIMESTAMP(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
    )

    widgets = relationship(
        "DashboardWidget",
        back_populates="dashboard",
        cascade="all, delete-orphan",
    )
    shares = relationship(
        "DashboardShare",
        back_populates="dashboard",
        cascade="all, delete-orphan",
    )


class DashboardShare(Base):
    """Explicit share grants for private/shared dashboards."""

    __tablename__ = "dashboard_share"
    __table_args__ = (
        UniqueConstraint(
            "dashboard_id",
            "share_type",
            "share_target_id",
            name="uq_dashboard_share_target",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    dashboard_id = Column(
        Integer,
        ForeignKey("dashboard.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    share_type = Column(String(32), nullable=False, index=True)
    share_target_id = Column(Integer, nullable=False, default=0, server_default="0", index=True)
    share_target_key = Column(String(64), nullable=True, index=True)
    permission = Column(String(16), nullable=False, default="view", server_default="view")
    created_by_user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    updated_at = Column(
        TIMESTAMP(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
    )

    dashboard = relationship("Dashboard", back_populates="shares")


class DashboardAuditLog(Base):
    """Audit trail for dashboard governance actions."""

    __tablename__ = "dashboard_audit_log"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    dashboard_id = Column(
        Integer,
        ForeignKey("dashboard.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    widget_id = Column(String(64), nullable=True, index=True)
    action = Column(String(64), nullable=False, index=True)
    before_state = Column(JSON, nullable=True)
    after_state = Column(JSON, nullable=True)
    details = Column(JSON, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now(), index=True)


class UserDashboardInitState(Base):
    """Tracks one-time default template provisioning per user + variant."""

    __tablename__ = "user_dashboard_init_state"
    __table_args__ = (
        UniqueConstraint("owner_user_id", "variant_slug", name="uq_user_dashboard_init"),
    )

    id = Column(Integer, primary_key=True, index=True)
    owner_user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    variant_slug = Column(String(32), nullable=False)
    initialized_at = Column(TIMESTAMP(timezone=True), server_default=func.now())


class DashboardWidget(Base):
    """Persisted custom dashboard widget (semantic or legacy api_path)."""

    __tablename__ = "dashboard_widget"

    id = Column(Integer, primary_key=True, index=True)
    dashboard_id = Column(
        Integer,
        ForeignKey("dashboard.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    external_id = Column(String(64), nullable=True, index=True)
    title = Column(String(128), nullable=False)
    widget_type = Column(String(32), nullable=False, default="legacy_api")
    visualization = Column(String(32), nullable=True)
    query_config = Column(JSON, nullable=True)
    chart_config = Column(JSON, nullable=True)
    legacy_config = Column(JSON, nullable=True)
    layout = Column(JSON, nullable=True)
    sort_order = Column(Integer, nullable=False, default=0, server_default="0")
    refresh_interval_seconds = Column(Integer, nullable=False, default=300, server_default="300")
    last_refreshed_at = Column(TIMESTAMP(timezone=True), nullable=True)
    enabled = Column(Boolean, nullable=False, default=True, server_default="true")
    is_system = Column(Boolean, nullable=False, default=False, server_default="false", index=True)
    system_key = Column(String(128), nullable=True, index=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    updated_at = Column(
        TIMESTAMP(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
    )

    dashboard = relationship("Dashboard", back_populates="widgets")


class CustomDashboardImportState(Base):
    """Tracks one-time localStorage import per user + variant."""

    __tablename__ = "custom_dashboard_import_state"
    __table_args__ = (
        UniqueConstraint("owner_user_id", "variant_slug", name="uq_custom_dashboard_import_user_variant"),
    )

    id = Column(Integer, primary_key=True, index=True)
    owner_user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    variant_slug = Column(String(32), nullable=False)
    migrated_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    widget_count = Column(Integer, nullable=False, default=0, server_default="0")
