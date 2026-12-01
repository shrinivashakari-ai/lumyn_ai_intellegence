from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session, joinedload

from app.custom_dashboard.models import DashboardDataset


@dataclass(frozen=True)
class MetricDefinition:
    key: str
    display_name: str
    internal_column: str | None
    value_type: str
    unit: str | None
    allowed_aggregations: tuple[str, ...]
    default_aggregation: str | None
    calculation_config: dict[str, Any] | None


@dataclass(frozen=True)
class DimensionDefinition:
    key: str
    display_name: str
    dimension_type: str
    join_config: dict[str, Any] | None


@dataclass(frozen=True)
class DatasetDefinition:
    key: str
    display_name: str
    description: str | None
    metrics: tuple[MetricDefinition, ...]
    dimensions: tuple[DimensionDefinition, ...]


@dataclass
class SemanticRegistry:
    datasets: dict[str, DatasetDefinition] = field(default_factory=dict)

    def get_dataset(self, key: str) -> DatasetDefinition | None:
        return self.datasets.get(key)

    def get_metric(self, dataset_key: str, metric_key: str) -> MetricDefinition | None:
        dataset = self.get_dataset(dataset_key)
        if dataset is None:
            return None
        for metric in dataset.metrics:
            if metric.key == metric_key:
                return metric
        return None

    def has_dimension(self, dataset_key: str, dimension_key: str) -> bool:
        dataset = self.get_dataset(dataset_key)
        if dataset is None:
            return False
        return any(dimension.key == dimension_key for dimension in dataset.dimensions)


def _to_metric_definition(row) -> MetricDefinition:
    aggregations = row.allowed_aggregations or []
    return MetricDefinition(
        key=row.key,
        display_name=row.display_name,
        internal_column=row.internal_column,
        value_type=row.value_type,
        unit=row.unit,
        allowed_aggregations=tuple(str(item).upper() for item in aggregations),
        default_aggregation=(
            str(row.default_aggregation).upper() if row.default_aggregation else None
        ),
        calculation_config=row.calculation_config,
    )


def _to_dimension_definition(row) -> DimensionDefinition:
    return DimensionDefinition(
        key=row.key,
        display_name=row.display_name,
        dimension_type=row.dimension_type,
        join_config=row.join_config,
    )


def build_registry_from_seed(seed_rows: list[dict]) -> SemanticRegistry:
    registry = SemanticRegistry()
    for row in seed_rows:
        metrics = tuple(
            MetricDefinition(
                key=metric["key"],
                display_name=metric["display_name"],
                internal_column=metric.get("internal_column"),
                value_type=metric.get("value_type", "number"),
                unit=metric.get("unit"),
                allowed_aggregations=tuple(
                    str(item).upper() for item in metric["allowed_aggregations"]
                ),
                default_aggregation=str(metric["default_aggregation"]).upper(),
                calculation_config=metric.get("calculation_config"),
            )
            for metric in row["metrics"]
            if metric.get("enabled", True)
        )
        dimensions = tuple(
            DimensionDefinition(
                key=dimension["key"],
                display_name=dimension["display_name"],
                dimension_type=dimension["dimension_type"],
                join_config=dimension.get("join_config"),
            )
            for dimension in row["dimensions"]
            if dimension.get("enabled", True)
        )
        registry.datasets[row["key"]] = DatasetDefinition(
            key=row["key"],
            display_name=row["display_name"],
            description=row.get("description"),
            metrics=metrics,
            dimensions=dimensions,
        )
    return registry


def load_semantic_registry(db: Session) -> SemanticRegistry:
    rows = (
        db.query(DashboardDataset)
        .options(
            joinedload(DashboardDataset.metrics),
            joinedload(DashboardDataset.dimensions),
        )
        .filter(DashboardDataset.enabled.is_(True))
        .order_by(DashboardDataset.id.asc())
        .all()
    )

    registry = SemanticRegistry()
    for row in rows:
        metrics = tuple(
            _to_metric_definition(metric)
            for metric in sorted(row.metrics, key=lambda item: item.id)
            if metric.enabled
        )
        dimensions = tuple(
            _to_dimension_definition(dimension)
            for dimension in sorted(row.dimensions, key=lambda item: item.id)
            if dimension.enabled
        )
        registry.datasets[row.key] = DatasetDefinition(
            key=row.key,
            display_name=row.display_name,
            description=row.description,
            metrics=metrics,
            dimensions=dimensions,
        )
    return registry
