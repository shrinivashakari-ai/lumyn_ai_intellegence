"""
Manual runner for daily and hourly space-utilization duration facts.

Usage:
  python migrations/run_space_utilization_daily_rollup.py --days 7
  python migrations/run_space_utilization_daily_rollup.py --date 2026-01-15
  python migrations/run_space_utilization_daily_rollup.py --from 2026-01-01 --to 2026-01-31
  python migrations/run_space_utilization_daily_rollup.py --days 30 --area-ids 1,2,3
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import date, datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

try:
    from dotenv import load_dotenv

    for env_file in ("environment.env", ".env", "../environment.env", "../.env"):
        if os.path.isfile(env_file):
            load_dotenv(env_file)
            break
except ImportError:
    pass

from app.database.occupancy_utilization_rollup import (
    rollup_space_utilization_daily_facts,
    rollup_space_utilization_hourly_facts,
    rollup_space_utilization_single_day,
)
from app.database.session import SessionLocal


def _parse_date(value: str) -> date:
    return datetime.strptime(value, "%Y-%m-%d").date()


def main() -> None:
    parser = argparse.ArgumentParser(description="Rebuild space-utilization duration facts")
    parser.add_argument("--days", type=int, help="Number of days ending today")
    parser.add_argument("--date", type=str, help="Single day YYYY-MM-DD")
    parser.add_argument("--from", dest="from_date", type=str, help="Start date YYYY-MM-DD")
    parser.add_argument("--to", dest="to_date", type=str, help="End date YYYY-MM-DD")
    parser.add_argument("--area-ids", type=str, help="Comma-separated area ids")
    args = parser.parse_args()

    area_ids = None
    if args.area_ids:
        area_ids = [int(x.strip()) for x in args.area_ids.split(",") if x.strip()]

    db = SessionLocal()
    try:
        if args.date:
            day = _parse_date(args.date)
            count = rollup_space_utilization_single_day(
                db, day, area_ids=area_ids, commit=True
            )
            hourly_count = rollup_space_utilization_hourly_facts(
                db,
                start_date=day,
                end_date=day,
                area_ids=area_ids,
                commit=True,
            )
        else:
            start = _parse_date(args.from_date) if args.from_date else None
            end = _parse_date(args.to_date) if args.to_date else None
            count = rollup_space_utilization_daily_facts(
                db,
                start_date=start,
                end_date=end,
                days=args.days,
                area_ids=area_ids,
                commit=True,
            )
            hourly_count = rollup_space_utilization_hourly_facts(
                db,
                start_date=start,
                end_date=end,
                days=args.days,
                area_ids=area_ids,
                commit=True,
            )
        print(
            "Upserted "
            f"{count} daily and {hourly_count} hourly space-utilization fact row(s)."
        )
    finally:
        db.close()


if __name__ == "__main__":
    main()
