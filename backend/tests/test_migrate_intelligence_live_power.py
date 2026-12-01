from app.database.migrate_intelligence_live_power import (
    ensure_intelligence_live_power_read_access,
)


class _Result:
    def __init__(self, value):
        self.value = value

    def scalar(self):
        return self.value


class _Connection:
    def __init__(self, role_exists):
        self.role_exists = role_exists
        self.statements = []

    def execute(self, statement, params=None):
        self.statements.append(str(statement))
        if params and params.get("role_name") == "lumyn_intelligence_ro":
            return _Result(self.role_exists)
        return _Result(None)


class _Transaction:
    def __init__(self, connection):
        self.connection = connection

    def __enter__(self):
        return self.connection

    def __exit__(self, exc_type, exc_value, traceback):
        return False


class _Engine:
    def __init__(self, role_exists=True):
        self.connection = _Connection(role_exists)

    def begin(self):
        return _Transaction(self.connection)


def test_live_power_grant_is_limited_to_required_columns():
    engine = _Engine()

    ensure_intelligence_live_power_read_access(engine)

    assert engine.connection.statements == [
        "SELECT 1 FROM pg_roles WHERE rolname = :role_name",
        "GRANT SELECT (area_id, instantaneous_power, updated_at, id) "
        "ON TABLE public.current_area_status TO lumyn_intelligence_ro",
    ]


def test_live_power_grant_is_skipped_when_read_only_role_is_missing():
    engine = _Engine(role_exists=False)

    ensure_intelligence_live_power_read_access(engine)

    assert engine.connection.statements == [
        "SELECT 1 FROM pg_roles WHERE rolname = :role_name",
    ]
