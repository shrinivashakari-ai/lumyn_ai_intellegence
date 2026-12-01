from __future__ import annotations

from sqlalchemy.orm import Session

from app.custom_dashboard.registry import load_semantic_registry
from app.custom_dashboard.schemas import (
    CustomDashboardMetadataResponse,
    DatasetMetadata,
    MetricMetadata,
)


def build_metadata_response(db: Session) -> CustomDashboardMetadataResponse:
    registry = load_semantic_registry(db)
    datasets: list[DatasetMetadata] = []

    for dataset in registry.datasets.values():
        measures = [
            MetricMetadata(
                key=metric.key,
                name=metric.display_name,
                unit=metric.unit,
                aggregations=list(metric.allowed_aggregations),
            )
            for metric in dataset.metrics
        ]
        dimensions = [dimension.key for dimension in dataset.dimensions]
        datasets.append(
            DatasetMetadata(
                key=dataset.key,
                name=dataset.display_name,
                description=dataset.description,
                measures=measures,
                dimensions=dimensions,
            )
        )

    return CustomDashboardMetadataResponse(datasets=datasets)
