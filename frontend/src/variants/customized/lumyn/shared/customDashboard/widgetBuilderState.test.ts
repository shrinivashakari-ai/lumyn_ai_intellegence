import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  allowsSpaceAverage,
  collapseLocationSplitRows,
  findUnsupportedAggregationMetric,
  filterNumericMetricRows,
  getAggregationLabel,
  getAllowedAggregations,
  getComparisonModeOptions,
  getLockedComparisonMode,
  getRankingMode,
  mergeGroupResultRows,
  rankRows,
  rankRowsKeepingUnranked,
  getSelectableMetricOptions,
  resolveAggregation,
  supportsMultipleMetrics,
} from "./widgetBuilderState.ts"

const LIVE_CATALOG = [
  { key: "consumption", aggregations: ["SUM", "AVG"] },
  { key: "savings", aggregations: ["SUM", "AVG"] },
  { key: "avg_power", aggregations: ["AVG"] },
  { key: "peak_power", aggregations: ["MAX"] },
  { key: "utilization_percentage", aggregations: ["SUM", "AVG"] },
  { key: "availability_percentage", aggregations: ["SUM", "AVG"] },
  { key: "occupied_hours", aggregations: ["SUM", "AVG"] },
  { key: "unoccupied_hours", aggregations: ["SUM"] },
  { key: "observed_hours", aggregations: ["SUM"] },
] as const

describe("getSelectableMetricOptions", () => {
  it("hides the removed Space metrics without hiding them from backend metadata", () => {
    const spaceCatalog = LIVE_CATALOG.filter((metric) =>
      metric.key === "utilization_percentage" ||
      metric.key === "availability_percentage" ||
      metric.key === "occupied_hours" ||
      metric.key === "unoccupied_hours" ||
      metric.key === "observed_hours",
    )
    const options = getSelectableMetricOptions("space", spaceCatalog)
    assert.deepEqual(
      options.map((metric) => metric.key),
      [
        "utilization_percentage",
        "availability_percentage",
        "occupied_hours",
      ],
    )
    assert.ok(spaceCatalog.some((metric) => metric.key === "unoccupied_hours"))
    assert.ok(spaceCatalog.some((metric) => metric.key === "observed_hours"))
  })

  it("does not change Energy metric choices", () => {
    assert.deepEqual(
      getSelectableMetricOptions("energy", LIVE_CATALOG).map((metric) => metric.key),
      LIVE_CATALOG.map((metric) => metric.key),
    )
  })
})

describe("resolveAggregation", () => {
  it("keeps the preferred aggregation when the catalog allows it", () => {
    assert.equal(resolveAggregation(["SUM", "AVG"], "AVG"), "AVG")
    assert.equal(resolveAggregation(["SUM", "AVG"], "SUM"), "SUM")
  })

  it("falls back to the first catalog aggregation when the preferred one is not allowed", () => {
    assert.equal(resolveAggregation(["SUM"], "AVG"), "SUM")
    assert.equal(resolveAggregation(["AVG"], "SUM"), "AVG")
    assert.equal(resolveAggregation(["MAX"], "SUM"), "MAX")
  })

  it("keeps the preferred aggregation for metrics outside the catalog", () => {
    assert.equal(resolveAggregation(undefined, "AVG"), "AVG")
    assert.equal(resolveAggregation([], "SUM"), "SUM")
  })
})

describe("allowsSpaceAverage", () => {
  const scope = {
    locationSource: "custom" as const,
    locationType: "floors" as const,
    selectedAreaIds: [] as number[],
    visualization: "bar" as const,
  }

  it("allows AVG for custom Areas, Special groups, and User groups", () => {
    assert.equal(allowsSpaceAverage({ ...scope, locationType: "areas" }), true)
    assert.equal(allowsSpaceAverage({ ...scope, locationType: "areas", selectedAreaIds: [12] }), true)
    assert.equal(allowsSpaceAverage({ ...scope, locationType: "special_groups" }), true)
    assert.equal(allowsSpaceAverage({ ...scope, locationType: "user_groups" }), true)
  })

  it("blocks AVG for Floors and dashboard location filters", () => {
    assert.equal(allowsSpaceAverage(scope), false)
    assert.equal(
      allowsSpaceAverage({ ...scope, locationSource: "dashboard", locationType: "areas" }),
      false,
    )
  })

  it("keeps the bubble quadrant rule of specific selected areas", () => {
    const bubble = { ...scope, visualization: "bubble" as const }
    assert.equal(allowsSpaceAverage({ ...bubble, locationType: "areas" }), false)
    assert.equal(allowsSpaceAverage({ ...bubble, locationType: "areas", selectedAreaIds: [12] }), true)
    assert.equal(allowsSpaceAverage({ ...bubble, locationType: "special_groups" }), false)
  })
})

describe("getAllowedAggregations", () => {
  it("keeps backend SUM and AVG choices for an area-based scope", () => {
    assert.deepEqual(
      getAllowedAggregations("space", "utilization_percentage", ["SUM", "AVG"], true),
      ["SUM", "AVG"],
    )
    assert.deepEqual(
      getAllowedAggregations("space", "availability_percentage", ["SUM", "AVG"], true),
      ["SUM", "AVG"],
    )
    assert.deepEqual(
      getAllowedAggregations("space", "occupied_hours", ["SUM", "AVG"], true),
      ["SUM", "AVG"],
    )
  })

  it("removes AVG outside an area-based scope", () => {
    const floorChoices = getAllowedAggregations(
      "space",
      "utilization_percentage",
      ["SUM", "AVG"],
      false,
    )
    assert.deepEqual(floorChoices, ["SUM"])
    assert.deepEqual(
      getAllowedAggregations("space", "occupied_hours", ["SUM", "AVG"], false),
      ["SUM"],
    )
    assert.deepEqual(
      getAllowedAggregations("space", "availability_percentage", ["SUM", "AVG"], false),
      ["SUM"],
    )
    assert.equal(resolveAggregation(floorChoices, "AVG"), "SUM")
  })

  it("keeps SUM available alongside AVG for an eligible scope", () => {
    const areaChoices = getAllowedAggregations(
      "space",
      "occupied_hours",
      ["SUM", "AVG"],
      true,
    )
    assert.deepEqual(areaChoices, ["SUM", "AVG"])
    assert.equal(resolveAggregation(areaChoices, "SUM"), "SUM")
  })

  it("resets AVG to SUM when the scope switches from Areas to Floors", () => {
    const areaChoices = getAllowedAggregations(
      "space",
      "utilization_percentage",
      ["SUM", "AVG"],
      true,
    )
    const floorChoices = getAllowedAggregations(
      "space",
      "utilization_percentage",
      ["SUM", "AVG"],
      false,
    )

    assert.equal(resolveAggregation(areaChoices, "AVG"), "AVG")
    assert.equal(resolveAggregation(floorChoices, "AVG"), "SUM")
    assert.equal(resolveAggregation(areaChoices, "SUM"), "SUM")
  })

  it("preserves the selected aggregation for another metric when it is backend-allowed", () => {
    const nextMetricChoices = getAllowedAggregations(
      "space",
      "occupied_hours",
      ["SUM", "AVG"],
      true,
    )

    assert.equal(resolveAggregation(nextMetricChoices, "AVG"), "AVG")
  })

  it("does not fabricate choices when backend metadata is missing or has no context-valid choices", () => {
    assert.deepEqual(getAllowedAggregations("space", "occupied_hours", undefined, true), [])
    assert.deepEqual(getAllowedAggregations("space", "occupied_hours", ["AVG"], false), [])
  })

  it("leaves other metrics' backend aggregation choices unchanged", () => {
    assert.deepEqual(getAllowedAggregations("energy", "consumption", ["SUM", "AVG"], false), ["SUM", "AVG"])
    assert.deepEqual(getAllowedAggregations("energy", "savings", ["SUM", "AVG"], false), ["SUM", "AVG"])
  })

  it("does not change AVG eligibility for unrelated Space metrics", () => {
    assert.deepEqual(
      getAllowedAggregations("space", "unoccupied_hours", ["SUM", "AVG"], false),
      ["SUM", "AVG"],
    )
  })
})

describe("saved aggregation validation", () => {
  it("rejects AVG for a saved calculation outside an area-based scope", () => {
    const contextualCatalog = LIVE_CATALOG.map((metric) => ({
      ...metric,
      aggregations: getAllowedAggregations(
        "space",
        metric.key,
        metric.aggregations,
        false,
      ),
    }))

    assert.equal(
      findUnsupportedAggregationMetric(
        ["utilization_percentage"],
        "AVG",
        contextualCatalog,
      )?.key,
      "utilization_percentage",
    )
  })
})

describe("getAggregationLabel", () => {
  it("uses metric-specific labels for Space Utilization aggregations", () => {
    assert.equal(getAggregationLabel("space", "utilization_percentage", "SUM"), "Utilization Percentage")
    assert.equal(getAggregationLabel("space", "utilization_percentage", "AVG"), "Average Utilization")
    assert.equal(getAggregationLabel("space", "occupied_hours", "SUM"), "Total Occupied Hours")
    assert.equal(getAggregationLabel("space", "occupied_hours", "AVG"), "Average Occupied Hours")
    assert.equal(getAggregationLabel("space", "availability_percentage", "SUM"), "Observed Availability Percentage")
    assert.equal(getAggregationLabel("space", "availability_percentage", "AVG"), "Average Observed Availability")
  })

  it("uses metric-specific labels for Energy aggregations", () => {
    assert.equal(getAggregationLabel("energy", "consumption", "SUM"), "Total Consumption")
    assert.equal(getAggregationLabel("energy", "consumption", "AVG"), "Average Consumption")
    assert.equal(getAggregationLabel("energy", "savings", "SUM"), "Total Savings")
    assert.equal(getAggregationLabel("energy", "savings", "AVG"), "Average Savings")
    assert.equal(getAggregationLabel("energy", "avg_power", "AVG"), "Average Power")
    assert.equal(getAggregationLabel("energy", "peak_power", "MAX"), "Peak Power")
  })

  it("uses readable generic labels for aggregations without a metric-specific label", () => {
    assert.equal(getAggregationLabel("energy", "peak_power", "SUM"), "Total")
    assert.equal(getAggregationLabel("space", "unoccupied_hours", "AVG"), "Average")
    assert.equal(getAggregationLabel("space", "occupied_hours", "MAX"), "Maximum")
  })
})

describe("supportsMultipleMetrics", () => {
  it("allows several metrics only for line, bar, and table charts", () => {
    for (const category of ["energy", "space"] as const) {
      assert.equal(supportsMultipleMetrics(category, "line"), true)
      assert.equal(supportsMultipleMetrics(category, "bar"), true)
      assert.equal(supportsMultipleMetrics(category, "table"), true)
      assert.equal(supportsMultipleMetrics(category, "pie"), false)
      assert.equal(supportsMultipleMetrics(category, "kpi"), false)
      assert.equal(supportsMultipleMetrics(category, "heatmap"), false)
      assert.equal(supportsMultipleMetrics(category, "bubble"), false)
    }
  })
})

describe("comparison rules", () => {
  it("locks KPI and pie to locations and heat maps to time", () => {
    for (const category of ["energy", "space"] as const) {
      assert.equal(getLockedComparisonMode(category, "kpi"), "location")
      assert.equal(getLockedComparisonMode(category, "pie"), "location")
      assert.equal(getLockedComparisonMode(category, "heatmap"), "time")
      assert.deepEqual(getComparisonModeOptions(category, "pie"), [])
      assert.deepEqual(getComparisonModeOptions(category, "kpi"), [])
      assert.deepEqual(getComparisonModeOptions(category, "heatmap"), [])
    }
  })

  it("offers time, location, and month over month for line, bar, and table", () => {
    for (const category of ["energy", "space"] as const) {
      for (const visualization of ["line", "bar", "table"] as const) {
        assert.equal(getLockedComparisonMode(category, visualization), null)
        assert.deepEqual(
          getComparisonModeOptions(category, visualization),
          ["time", "location", "month_over_month"],
        )
      }
    }
  })

  it("leaves the bubble chart comparison unlocked", () => {
    assert.equal(getLockedComparisonMode("space", "bubble"), null)
    assert.equal(getLockedComparisonMode("energy", "bubble"), null)
    assert.deepEqual(getComparisonModeOptions("space", "bubble"), [])
  })
})

describe("getRankingMode", () => {
  it("shows standard ranking only for bar and table location comparisons", () => {
    assert.equal(getRankingMode("bar", true), "standard")
    assert.equal(getRankingMode("table", true), "standard")
    assert.equal(getRankingMode("bar", false), null)
    assert.equal(getRankingMode("table", false), null)
  })

  it("limits pie ranking to top-N and hides unsupported visualizations", () => {
    assert.equal(getRankingMode("pie", true), "top_n_only")
    assert.equal(getRankingMode("pie", false), null)
    assert.equal(getRankingMode("kpi", true), null)
    assert.equal(getRankingMode("line", true), null)
    assert.equal(getRankingMode("bubble", true), null)
    assert.equal(getRankingMode("heatmap", true), null)
    assert.equal(getRankingMode("playback", true), null)
  })
})

describe("rankRows", () => {
  const rows = [
    { area: "Beta", consumption: 10 },
    { area: "Alpha", consumption: 10 },
    { area: "Null", consumption: null },
    { area: "Invalid", consumption: "12" },
    { area: "Lowest", consumption: 2 },
  ]

  it("sorts highest-first and lowest-first, with deterministic ties", () => {
    assert.deepEqual(
      rankRows(rows, "consumption", "highest").map((row) => row.area),
      ["Alpha", "Beta", "Lowest"],
    )
    assert.deepEqual(
      rankRows(rows, "consumption", "lowest").map((row) => row.area),
      ["Lowest", "Alpha", "Beta"],
    )
  })

  it("applies a top-N limit and returns all valid rows when no limit is set", () => {
    assert.deepEqual(
      rankRows(rows, "consumption", "highest", 2).map((row) => row.area),
      ["Alpha", "Beta"],
    )
    assert.equal(rankRows(rows, "consumption", "highest").length, 3)
  })

  it("ranks merged group-level values rather than ranking each group independently", () => {
    const mergedGroups = [
      { category_group: "Meeting Rooms", occupied_hours: 5 },
      { category_group: "Open Office", occupied_hours: 18 },
      { category_group: "Private Offices", occupied_hours: 11 },
    ]
    assert.deepEqual(
      rankRows(mergedGroups, "occupied_hours", "highest", 2)
        .map((row) => row.category_group),
      ["Open Office", "Private Offices"],
    )
  })

  it("returns no ranked extremes for empty or entirely non-numeric values", () => {
    assert.deepEqual(rankRows([], "consumption", "highest"), [])
    assert.deepEqual(
      rankRows([{ area: "Null", consumption: null }], "consumption", "highest"),
      [],
    )
  })

  it("rejects a non-positive or non-integer limit", () => {
    assert.throws(() => rankRows(rows, "consumption", "highest", 0), RangeError)
    assert.throws(() => rankRows(rows, "consumption", "highest", 1.5), RangeError)
  })
})

describe("rankRowsKeepingUnranked", () => {
  it("keeps null-valued selected groups visible after ranked values and outside the numeric top-N", () => {
    const rows = [
      { category_group: "4 PAX Meeting Room", availability_percentage: null },
      { category_group: "8 PAX Meeting Room", availability_percentage: 92.59 },
      { category_group: "2 Pax", availability_percentage: 25 },
    ]

    assert.deepEqual(
      rankRowsKeepingUnranked(rows, "availability_percentage", "highest", 1)
        .map((row) => row.category_group),
      ["8 PAX Meeting Room", "4 PAX Meeting Room"],
    )
    assert.deepEqual(
      rankRowsKeepingUnranked(rows, "availability_percentage", "lowest")
        .map((row) => row.category_group),
      ["4 PAX Meeting Room", "2 Pax", "8 PAX Meeting Room"],
    )
    assert.deepEqual(
      rankRowsKeepingUnranked(rows, "availability_percentage", "lowest", 1)
        .map((row) => row.category_group),
      ["4 PAX Meeting Room", "2 Pax"],
    )
  })
})

describe("filterNumericMetricRows", () => {
  it("omits locations with null, non-numeric, or non-finite chart values", () => {
    const rows = [
      { floor: "3rd Floor", availability_percentage: 92.59 },
      { floor: "2nd Floor", availability_percentage: null },
      { floor: "1st Floor", availability_percentage: "0" },
      { floor: "Ground Floor", availability_percentage: Number.NaN },
    ]

    assert.deepEqual(
      filterNumericMetricRows(rows, "availability_percentage"),
      [{ floor: "3rd Floor", availability_percentage: 92.59 }],
    )
    assert.deepEqual(filterNumericMetricRows([], "availability_percentage"), [])
  })
})

describe("collapseLocationSplitRows", () => {
  it("returns rows unchanged when the backend did not split by location", () => {
    const rows = [{ time: "08:00", savings: 243.75 }, { time: "09:00", savings: 243.75 }]
    assert.deepEqual(
      collapseLocationSplitRows(rows, ["time"], [{ key: "savings", aggregation: "SUM" }]),
      { rows, collapsed: false },
    )
  })

  it("folds per-area rows into one row per time bucket using each metric's aggregation", () => {
    assert.deepEqual(
      collapseLocationSplitRows(
        [
          { time: "08:00", area: "TANAYA CABIN", savings: 220, peak_power: 5, avg_power: 2 },
          { time: "08:00", area: "PRAJWAL CABIN", savings: 175, peak_power: 9, avg_power: 4 },
          { time: "09:00", area: "TANAYA CABIN", savings: 100, peak_power: 3, avg_power: null },
        ],
        ["time"],
        [
          { key: "savings", aggregation: "SUM" },
          { key: "peak_power", aggregation: "MAX" },
          { key: "avg_power", aggregation: "AVG" },
        ],
      ),
      {
        collapsed: true,
        rows: [
          { time: "08:00", savings: 395, peak_power: 9, avg_power: 3 },
          { time: "09:00", savings: 100, peak_power: 3, avg_power: null },
        ],
      },
    )
  })

  it("keeps a requested location dimension instead of folding it", () => {
    const rows = [{ time: "08:00", area: "A", savings: 1 }, { time: "08:00", area: "B", savings: 2 }]
    assert.equal(
      collapseLocationSplitRows(rows, ["time", "area"], [{ key: "savings", aggregation: "SUM" }]).collapsed,
      false,
    )
  })
})

describe("mergeGroupResultRows", () => {
  it("keeps every selected group and supplies null metric values when it has no rows", () => {
    assert.deepEqual(
      mergeGroupResultRows(
        [
          { name: "4 PAX Meeting Room", rows: [] },
          { name: "8 PAX Meeting Room", rows: [{ availability_percentage: 92.59 }] },
          { name: "2 Pax", rows: [{ availability_percentage: 25 }] },
        ],
        ["availability_percentage"],
      ),
      [
        {
          availability_percentage: null,
          category_group: "4 PAX Meeting Room",
        },
        {
          availability_percentage: 92.59,
          category_group: "8 PAX Meeting Room",
        },
        {
          availability_percentage: 25,
          category_group: "2 Pax",
        },
      ],
    )
  })
})

describe("findUnsupportedAggregationMetric", () => {
  it("returns nothing when every metric supports the aggregation", () => {
    assert.equal(findUnsupportedAggregationMetric(["consumption", "savings"], "AVG", LIVE_CATALOG), undefined)
  })

  it("reports the first metric that rejects the aggregation", () => {
    assert.equal(
      findUnsupportedAggregationMetric(["occupied_hours", "observed_hours"], "AVG", LIVE_CATALOG)?.key,
      "observed_hours",
    )
    assert.equal(
      findUnsupportedAggregationMetric(["peak_power", "savings"], "MAX", LIVE_CATALOG)?.key,
      "savings",
    )
  })

  it("ignores metrics outside the catalog", () => {
    assert.equal(findUnsupportedAggregationMetric(["occupancy" as never], "AVG", LIVE_CATALOG), undefined)
  })
})
