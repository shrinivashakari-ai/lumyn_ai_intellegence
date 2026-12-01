from app.database.migrate_alert_workflow import ensure_alert_workflow_read_access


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


def test_read_only_intelligence_role_can_read_alert_workflow_settings():
    engine = _Engine()

    ensure_alert_workflow_read_access(engine)

    grants = [
        statement
        for statement in engine.connection.statements
        if statement.startswith("GRANT")
    ]
    assert grants == [
        "GRANT SELECT ON TABLE public.alert_acknowledgements TO lumyn_intelligence_ro",
        "GRANT SELECT ON TABLE public.alert_user_actions TO lumyn_intelligence_ro",
        "GRANT SELECT ON TABLE public.alert_type_display_settings TO lumyn_intelligence_ro",
    ]
