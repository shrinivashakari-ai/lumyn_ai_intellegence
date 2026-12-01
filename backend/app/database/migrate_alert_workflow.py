from sqlalchemy import text
from sqlalchemy.engine import Engine


def ensure_alert_workflow_read_access(engine: Engine) -> None:
    """Grant the local Intelligence role read-only access to alert settings."""
    with engine.begin() as connection:
        role_exists = connection.execute(
            text("SELECT 1 FROM pg_roles WHERE rolname = :role_name"),
            {"role_name": "lumyn_intelligence_ro"},
        ).scalar()
        if role_exists:
            for table_name in (
                "alert_acknowledgements",
                "alert_user_actions",
                "alert_type_display_settings",
            ):
                connection.execute(
                    text(
                        f"GRANT SELECT ON TABLE public.{table_name} "
                        "TO lumyn_intelligence_ro"
                    )
                )
