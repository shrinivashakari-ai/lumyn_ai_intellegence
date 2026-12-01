from app.database.migrate_intelligence_diagnostics import (
    ensure_intelligence_diagnostics_access,
)


class _Result:
    def scalar(self):
        return True


class _Connection:
    def __init__(self):
        self.statements = []

    def execute(self, statement, params=None):
        self.statements.append(str(statement))
        return _Result()


class _Transaction:
    def __init__(self, connection):
        self.connection = connection

    def __enter__(self):
        return self.connection

    def __exit__(self, exc_type, exc_value, traceback):
        return False


class _Engine:
    def __init__(self):
        self.connection = _Connection()

    def begin(self):
        return _Transaction(self.connection)


def test_diagnostics_table_is_not_accessible_to_public_or_intelligence_ro():
    engine = _Engine()

    ensure_intelligence_diagnostics_access(engine)

    revokes = [
        statement
        for statement in engine.connection.statements
        if statement.startswith("REVOKE")
    ]
    assert revokes == [
        "REVOKE ALL PRIVILEGES ON TABLE "
        "public.intelligence_interaction_logs FROM PUBLIC",
        "REVOKE ALL PRIVILEGES ON TABLE "
        "public.intelligence_interaction_logs FROM lumyn_intelligence_ro",
    ]
