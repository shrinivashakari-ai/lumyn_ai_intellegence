"""
Add the partial (area_id, created_at) index used by Intelligence occupancy reads.

WHY
The Intelligence read layer (app/intelligence/service.py::_latest_per_area) picks
the newest occupancy row per area with:

    SELECT ... row_number() OVER (
        PARTITION BY area_id ORDER BY created_at DESC, id DESC)
    FROM area_occupancy_stats
    WHERE area_id = ANY(...) AND approximated_filler IS NOT TRUE

area_occupancy_stats only had (area_code, processor_id) and
(created_date, timespan_6hr) indexes, so that read degraded into a parallel
sequential scan plus a sort of the whole table.

WHY PARTIAL
Measured on the live table (752,502 rows, 111 MB, 51 in-scope areas):
  * rows belonging to the in-scope areas: 105,209 (13.98%)
  * of those, filler rows (approximated_filler = TRUE): 75,667 (71.9%)
The query always excludes filler rows, so the partial predicate removes ~72% of
the index entries that a plain (area_id, created_at) index would still visit.

The index therefore mirrors the query exactly: the equality/partition column
(area_id), the ordering column (created_at), and the query's own predicate.
`id DESC` is an unresolved tiebreaker and is deliberately not indexed.

WHY SAFE TO RERUN
CREATE INDEX IF NOT EXISTS, so re-running is a no-op. The statement takes a
SHARE lock that blocks writes to area_occupancy_stats for its duration; run it
during a maintenance window if write latency matters. Use DROP INDEX
CONCURRENTLY/CREATE INDEX CONCURRENTLY outside a transaction if downtime is not
acceptable.

EXPECTED PERFORMANCE
Measured before the index, EXPLAIN (ANALYZE, BUFFERS), 51 in-scope areas:
    Execution Time: 83.6 ms   Buffers: shared hit=760 read=7309
    Parallel Seq Scan -> Sort (9847 rows/worker) -> WindowAgg
and with all 156 areas:
    Execution Time: 115.6 ms  Buffers: shared hit=856 read=7213, temp read=494
    Sort spilled to disk (external merge 3952 kB)
After the index the planner can satisfy PARTITION BY area_id ORDER BY created_at
with an index-only ordered walk per area, removing both the sequential scan and
the sort; the spill-to-disk path disappears as well. Verify after applying with:

  EXPLAIN (ANALYZE, BUFFERS) <the query above with real area ids>

The post-index numbers above are an expectation, not a measurement: the index is
not created by this repository's automated checks.

Usage:
  1. Ensure the app database engine is configured (environment/env as usual).
  2. From the backend root or migrations folder, run:
       python migrations/add_area_occupancy_stats_index.py
"""

from app.database.session import engine
from sqlalchemy import text
import sys

INDEX_NAME = "ix_area_occupancy_stats_area_id_created_at"
INDEX_SQL = (
    f"CREATE INDEX IF NOT EXISTS {INDEX_NAME} "
    "ON area_occupancy_stats (area_id, created_at) "
    "WHERE approximated_filler IS NOT TRUE"
)


def add_index():
    try:
        with engine.connect() as connection:
            print(f"Creating index: {INDEX_NAME}...", end=" ")
            connection.execute(text(INDEX_SQL))
            connection.commit()

            definition = connection.execute(
                text("SELECT indexdef FROM pg_indexes WHERE indexname = :name"),
                {"name": INDEX_NAME},
            ).scalar()
            if definition:
                print("created successfully")
                print(f"\n{definition}")
            else:
                print("FAILED (index not found after CREATE)")
                sys.exit(1)

        print("\nNote: index creation may take some time on large tables.")

    except Exception as exc:
        print(f"Error: {exc}")
        sys.exit(1)


if __name__ == "__main__":
    add_index()
