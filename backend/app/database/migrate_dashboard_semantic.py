"""Idempotent dashboard semantic model tables (Phase 2)."""

from __future__ import annotations

from sqlalchemy import inspect
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.custom_dashboard.models import (
    DashboardDataset,
    DashboardDimension,
    DashboardMetric,
)
from app.custom_dashboard.seed_data import SEMANTIC_SEED_DATA

_SEMANTIC_MODELS = (
    DashboardDataset,
    DashboardMetric,
    DashboardDimension,
)


def _table_exists(engine: Engine, table_name: str) -> bool:
    insp = inspect(engine)
    try:
        return table_name in insp.get_table_names()
    except Exception:
        return False


def ensure_dashboard_semantic_tables(engine: Engine) -> None:
    for model in _SEMANTIC_MODELS:
        model.__table__.create(engine, checkfirst=True)


def dashboard_semantic_tables_present(engine: Engine) -> bool:
    return all(_table_exists(engine, model.__tablename__) for model in _SEMANTIC_MODELS)


def seed_dashboard_semantic_model(db: Session) -> dict[str, int]:
    """Insert or update semantic datasets, metrics, and dimensions."""
    created = {"datasets": 0, "metrics": 0, "dimensions": 0}

    for dataset_seed in SEMANTIC_SEED_DATA:
        dataset = (
            db.query(DashboardDataset)
            .filter(DashboardDataset.key == dataset_seed["key"])
            .one_or_none()
        )
        if dataset is None:
            dataset = DashboardDataset(
                key=dataset_seed["key"],
                display_name=dataset_seed["display_name"],
                description=dataset_seed.get("description"),
                enabled=dataset_seed.get("enabled", True),
            )
            db.add(dataset)
            db.flush()
            created["datasets"] += 1
        else:
            dataset.display_name = dataset_seed["display_name"]
            dataset.description = dataset_seed.get("description")
            dataset.enabled = dataset_seed.get("enabled", True)

        existing_metrics = {metric.key: metric for metric in dataset.metrics}
        for metric_seed in dataset_seed["metrics"]:
            metric = existing_metrics.get(metric_seed["key"])
            if metric is None:
                metric = DashboardMetric(dataset_id=dataset.id, key=metric_seed["key"])
                db.add(metric)
                created["metrics"] += 1
            metric.display_name = metric_seed["display_name"]
            metric.internal_column = metric_seed.get("internal_column")
            metric.value_type = metric_seed.get("value_type", "number")
            metric.unit = metric_seed.get("unit")
            metric.allowed_aggregations = metric_seed["allowed_aggregations"]
            metric.default_aggregation = metric_seed["default_aggregation"]
            metric.calculation_config = metric_seed.get("calculation_config")
            metric.enabled = metric_seed.get("enabled", True)

        existing_dimensions = {dimension.key: dimension for dimension in dataset.dimensions}
        for dimension_seed in dataset_seed["dimensions"]:
            dimension = existing_dimensions.get(dimension_seed["key"])
            if dimension is None:
                dimension = DashboardDimension(
                    dataset_id=dataset.id,
                    key=dimension_seed["key"],
                )
                db.add(dimension)
                created["dimensions"] += 1
            dimension.display_name = dimension_seed["display_name"]
            dimension.dimension_type = dimension_seed["dimension_type"]
            dimension.join_config = dimension_seed.get("join_config")
            dimension.enabled = dimension_seed.get("enabled", True)

    db.commit()
    return created
