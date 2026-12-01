from __future__ import annotations

from typing import Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


ALLOWED_AGGREGATIONS = frozenset({"SUM", "AVG", "MAX", "MIN", "COUNT"})
ALLOWED_FILTER_DIMENSIONS = frozenset({"floor", "area", "processor"})
ALLOWED_RANKING_DIRECTIONS = frozenset({"asc", "desc"})


class MetricQuerySpec(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    name: str | None = None
    key: str | None = None
    aggregation: str | None = None

    @model_validator(mode="after")
    def resolve_metric_key(self) -> "MetricQuerySpec":
        if not self.name and not self.key:
            raise ValueError("Each metric requires 'key' or 'name'")
        if not self.name:
            self.name = self.key
        return self


class TimeRangeSpec(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    start: str = Field(alias="from")
    end: str = Field(alias="to")


class RankingSpec(BaseModel):
    """Optional result ranking (ORDER BY / LIMIT) for semantic queries.

    Absent ranking or ``enabled=false`` must leave query execution unchanged.
    Persisted under ``query_config.ranking``; not part of chart_config.
    """

    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    direction: str = "desc"
    limit: int | None = None
    metric_key: str | None = None

    @field_validator("direction", mode="before")
    @classmethod
    def normalize_direction(cls, value: Any) -> str:
        if value is None or value == "":
            return "desc"
        text = str(value).strip().lower()
        if text not in ALLOWED_RANKING_DIRECTIONS:
            raise ValueError("direction must be 'asc' or 'desc'")
        return text

    @field_validator("limit", mode="before")
    @classmethod
    def normalize_limit(cls, value: Any) -> int | None:
        if value is None or value == "":
            return None
        if isinstance(value, bool):
            raise ValueError("limit must be a positive integer or null")
        try:
            number = int(value)
        except (TypeError, ValueError) as exc:
            raise ValueError("limit must be a positive integer or null") from exc
        if number < 1:
            raise ValueError("limit must be a positive integer (>= 1) or null")
        return number

    @field_validator("metric_key", mode="before")
    @classmethod
    def normalize_metric_key(cls, value: Any) -> str | None:
        if value is None or value == "":
            return None
        return str(value).strip()


class DashboardQueryRequest(BaseModel):
    """Semantic query configuration for custom dashboard execution."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    dataset: str
    metrics: list[Union[str, MetricQuerySpec]] = Field(min_length=1)
    dimensions: list[str] = Field(default_factory=list)
    filters: dict[str, Any] | None = None
    time_range: TimeRangeSpec | None = None
    time_range_spec: TimeRangeSpec | None = Field(default=None, exclude=True)
    start_date: str | None = None
    end_date: str | None = None
    granularity: str | None = None
    ranking: RankingSpec | None = None
    period_comparison: Literal["month_over_month"] | None = None

    @field_validator("metrics", mode="before")
    @classmethod
    def normalize_metrics(cls, value: list[Any]) -> list[Any]:
        if not isinstance(value, list) or not value:
            raise ValueError("metrics must contain at least one entry")
        return value

    @model_validator(mode="before")
    @classmethod
    def normalize_time_range(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        payload = dict(data)
        if payload.get("time_range") and isinstance(payload["time_range"], dict):
            payload["time_range_spec"] = payload["time_range"]
        return payload

    @model_validator(mode="after")
    def unify_time_range(self) -> "DashboardQueryRequest":
        if self.time_range is not None and self.time_range_spec is None:
            self.time_range_spec = self.time_range
        return self


class DashboardQueryConfig(BaseModel):
    """Legacy flat query config shape supported by the validator."""

    model_config = ConfigDict(extra="forbid")

    dataset: str
    metric: str
    aggregation: str | None = None
    group_by: str | None = None
    interval: str | None = None


class MetricMetadata(BaseModel):
    key: str
    name: str
    unit: str | None = None
    aggregations: list[str]


class DatasetMetadata(BaseModel):
    key: str
    name: str
    description: str | None = None
    measures: list[MetricMetadata]
    dimensions: list[str]


class CustomDashboardMetadataResponse(BaseModel):
    datasets: list[DatasetMetadata]


class ResultColumn(BaseModel):
    key: str
    type: str
    unit: str | None = None


class DashboardQueryResult(BaseModel):
    columns: list[ResultColumn]
    rows: list[dict[str, Any]]
    cache_hit: bool | None = None
    execution_time_ms: int | None = None


class BatchQueryItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    widget_id: str
    query: DashboardQueryRequest


class BatchQueryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    queries: list[BatchQueryItem] = Field(min_length=1, max_length=50)


class BatchQueryResultItem(BaseModel):
    widget_id: str
    result: DashboardQueryResult | None = None
    error: str | None = None
    cache_hit: bool = False
    execution_time_ms: int | None = None


class BatchQueryResponse(BaseModel):
    results: list[BatchQueryResultItem]


class ValidationErrorDetail(BaseModel):
    field: str
    message: str


class QueryValidationResult(BaseModel):
    valid: bool
    errors: list[ValidationErrorDetail] = Field(default_factory=list)
    normalized: DashboardQueryRequest | None = None


class QueryValidationError(Exception):
    def __init__(self, errors: list[ValidationErrorDetail]):
        self.errors = errors
        super().__init__("; ".join(error.message for error in errors))
