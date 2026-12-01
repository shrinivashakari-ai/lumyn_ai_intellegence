from datetime import datetime
from typing import Optional


def alert_reference(source: str, record_id: int, reported_at: Optional[datetime]) -> str:
    event_time = reported_at or datetime.min
    return f"{source}:{record_id}:{event_time.strftime('%Y%m%dT%H%M%S%f')}"
