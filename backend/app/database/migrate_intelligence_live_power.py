from sqlalchemy import text
from sqlalchemy.engine import Engine


def ensure_intelligence_live_power_read_access(engine: Engine) -> None:
    """Grant Intelligence read-only access to the live power fields it uses."""
    with engine.begin() as connection:
        role_exists = connection.execute(
            text("SELECT 1 FROM pg_roles WHERE rolname = :role_name"),
            {"role_name": "lumyn_intelligence_ro"},
        ).scalar()
        if role_exists:
            connection.execute(
                text(
                    "GRANT SELECT (area_id, instantaneous_power, updated_at, id) "
                    "ON TABLE public.current_area_status "
                    "TO lumyn_intelligence_ro"
                )
            )
