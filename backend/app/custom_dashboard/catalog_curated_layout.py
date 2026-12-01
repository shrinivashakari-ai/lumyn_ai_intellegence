"""Curated landing dashboard widget keys — none while catalog seeding is empty."""

from __future__ import annotations

CURATED_ENERGY_SYSTEM_KEYS: tuple[str, ...] = ()
CURATED_SPACE_SYSTEM_KEYS: tuple[str, ...] = ()
CURATED_SYSTEM_KEYS: frozenset[str] = frozenset()


def curated_sort_order(system_key: str, fallback: int) -> int:
    if system_key in CURATED_ENERGY_SYSTEM_KEYS:
        return CURATED_ENERGY_SYSTEM_KEYS.index(system_key)
    if system_key in CURATED_SPACE_SYSTEM_KEYS:
        return 100 + CURATED_SPACE_SYSTEM_KEYS.index(system_key)
    return 1000 + fallback
