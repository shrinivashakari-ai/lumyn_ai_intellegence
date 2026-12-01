from sqlalchemy import text
from sqlalchemy.engine import Engine


def ensure_intelligence_diagnostics_access(engine: Engine) -> None:
    """Keep retained Intelligence diagnostics out of the read-only app role."""
    with engine.begin() as connection:
        table_exists = connection.execute(
            text("SELECT to_regclass('public.intelligence_interaction_logs')")
        ).scalar()
        if not table_exists:
            return

        connection.execute(
            text(
                "REVOKE ALL PRIVILEGES ON TABLE "
                "public.intelligence_interaction_logs FROM PUBLIC"
            )
        )
        role_exists = connection.execute(
            text("SELECT 1 FROM pg_roles WHERE rolname = :role_name"),
            {"role_name": "lumyn_intelligence_ro"},
        ).scalar()
        if role_exists:
            connection.execute(
                text(
                    "REVOKE ALL PRIVILEGES ON TABLE "
                    "public.intelligence_interaction_logs "
                    "FROM lumyn_intelligence_ro"
                )
            )
