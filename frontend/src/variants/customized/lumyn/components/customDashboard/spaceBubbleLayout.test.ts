import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { CustomChartResult } from "../../api/customDashboard"
import type { FloorPlanBoundary, FloorPlanCoordinate } from "../../types/floorPlan"
import {
  assignAreaIdsByName,
  layoutSpaceBubbleAreas,
  spaceBubbleAreaColor,
  spaceBubbleGranularityForRange,
} from "./spaceBubbleLayout.ts"

function makeResult(
  rows: CustomChartResult["rows"],
): CustomChartResult {
  return {
    columns: [
      { key: "area_id", label: "Area ID" },
      { key: "area", label: "Area" },
      { key: "floor", label: "Floor" },
      { key: "utilization_percentage", label: "Utilization (%)" },
    ],
    rows,
  }
}

const boundary: FloorPlanBoundary = {
  xLeft: 0,
  xRight: 1000,
  yTop: 0,
  yBottom: 1000,
}

function rectangle(x: number, y: number): FloorPlanCoordinate[][] {
  return [[
    { x, y },
    { x: x + 100, y },
    { x: x + 100, y: y + 100 },
    { x, y: y + 100 },
  ]]
}

const floorGeometry = {
  floorId: 12,
  floorName: "Floor 1",
  boundary,
  areas: [
    { id: 1, coordinates: rectangle(700, 200) },
    { id: 2, coordinates: rectangle(200, 200) },
    { id: 3, coordinates: rectangle(200, 700) },
    { id: 4, coordinates: rectangle(700, 700) },
  ],
}

describe("spaceBubbleAreaColor", () => {
  it("automatically assigns stable, area-specific colors", () => {
    const areaIds = [1, 2, 3, 4, 100, 101]
    const colors = areaIds.map(spaceBubbleAreaColor)
    assert.deepEqual(colors, areaIds.map(spaceBubbleAreaColor))
    assert.equal(new Set(colors).size, areaIds.length)
  })
})

describe("spaceBubbleGranularityForRange", () => {
  const now = new Date(2025, 5, 12, 12, 30)

  it("uses hourly facts for a range matching today", () => {
    assert.equal(spaceBubbleGranularityForRange("2025-06-12", "2025-06-12", now), "hour")
  })

  it("uses daily facts for prior-day and multi-day ranges", () => {
    assert.equal(spaceBubbleGranularityForRange("2025-06-11", "2025-06-11", now), "day")
    assert.equal(spaceBubbleGranularityForRange("2025-06-11", "2025-06-12", now), "day")
  })
})

describe("layoutSpaceBubbleAreas", () => {
  it("deduplicates areas and assigns quadrants based on their floor-plan polygon centers", () => {
    const result = makeResult([
      { area_id: 1, area: "Boardroom", floor: "Floor 1", utilization_percentage: 40 },
      { area_id: 2, area: "Reception", floor: "Floor 1", utilization_percentage: 20 },
      { area_id: 1, area: "Boardroom", floor: "Floor 1", utilization_percentage: 40 },
      { area_id: 3, area: "Cafe", floor: "Floor 1", utilization_percentage: 60 },
      { area_id: 4, area: "Office", floor: "Floor 1", utilization_percentage: 80 },
    ])

    const points = layoutSpaceBubbleAreas(result, [floorGeometry])
    assert.deepEqual(points.map((point) => point.areaId), [1, 2, 3, 4])
    assert.deepEqual(points.map((point) => point.quadrantIndex), [0, 1, 2, 3])
    assert.deepEqual(
      points.map((point) => [point.x, point.y]),
      [[600, 115], [200, 115], [200, 345], [600, 345]],
    )
    assert.equal(points[0].floorName, "Floor 1")
  })

  it("keeps floor-plan positions unchanged when only metric values change", () => {
    const original = makeResult([
      { area_id: 1, area: "One", floor: "North", utilization_percentage: 10 },
      { area_id: 2, area: "Two", floor: "South", utilization_percentage: 20 },
    ])
    const updated = makeResult([
      { area_id: 1, area: "One", floor: "North", utilization_percentage: 90 },
      { area_id: 2, area: "Two", floor: "South", utilization_percentage: 5 },
    ])

    const positions = (result: CustomChartResult) =>
      layoutSpaceBubbleAreas(result, [{
        ...floorGeometry,
        areas: [
          { id: 1, coordinates: rectangle(700, 200) },
          { id: 2, coordinates: rectangle(200, 700) },
        ],
      }]).map(({ areaId, x, y }) => ({ areaId, x, y }))
    assert.deepEqual(positions(updated), positions(original))
  })

  it("maps each selected floor using that floor's own coordinate bounds", () => {
    const result = makeResult([
      { area_id: 1, area: "Northwest", floor: "Floor 1", utilization_percentage: 10 },
      { area_id: 5, area: "Southwest", floor: "Floor 2", utilization_percentage: 20 },
    ])
    const secondFloorGeometry = {
      floorId: 13,
      floorName: "Floor 2",
      boundary: { xLeft: 1000, xRight: 2000, yTop: 2000, yBottom: 3000 },
      areas: [{ id: 5, coordinates: rectangle(1000, 2500) }],
    }

    const points = layoutSpaceBubbleAreas(result, [
      floorGeometry,
      secondFloorGeometry,
    ])

    assert.deepEqual(points.map(({ quadrantIndex }) => quadrantIndex), [0, 2])
    assert.deepEqual(
      points.map(({ x, y }) => [Number(x.toFixed(4)), Number(y.toFixed(4))]),
      [[600, 115], [40, 253]],
    )
    assert.equal(points[1].floorName, "Floor 2")
  })

  it("omits areas with invalid IDs or unavailable floor-plan coordinates", () => {
    const result = makeResult([
      { area: "No ID", floor: "Floor 1", utilization_percentage: 10 },
      { area_id: "4", area: "Text ID", floor: "Floor 1", utilization_percentage: 20 },
      { area_id: null, area: "Null ID", floor: "Floor 1", utilization_percentage: 30 },
      { area_id: 5, area: "No geometry", floor: "Floor 1", utilization_percentage: 40 },
    ])
    assert.deepEqual(layoutSpaceBubbleAreas(result, [floorGeometry]), [])
  })

  it("renders valid area points when size metrics are missing or non-finite and bounds bubble size", () => {
    const result = makeResult([
      { area_id: 1, area: "Missing metric", floor: "Floor 1", utilization_percentage: null },
      { area_id: 2, area: "Finite metric", floor: "Floor 1", utilization_percentage: 100 },
      { area_id: 3, area: "Non-finite metric", floor: "Floor 1", utilization_percentage: Number.NaN },
    ])
    const points = layoutSpaceBubbleAreas(result, [floorGeometry], "utilization_percentage")

    assert.equal(points.length, 3)
    assert.ok(points.every((point) => point.radius >= 2 && point.radius <= 16))
    assert.equal(points.find((point) => point.areaId === 1)?.radius, 10)
    assert.equal(points.find((point) => point.areaId === 3)?.radius, 10)
  })

  it("does not create bubbles if the result has no area ID column", () => {
    assert.deepEqual(layoutSpaceBubbleAreas({
      columns: [{ key: "area", label: "Area" }],
      rows: [{ area: "Unidentified" }],
    }, [floorGeometry]), [])
  })
})

describe("assignAreaIdsByName", () => {
  const namedFloor = {
    ...floorGeometry,
    areas: [
      { id: 1, coordinates: rectangle(700, 200), name: "Boardroom" },
      { id: 2, coordinates: rectangle(200, 200), name: "Desk" },
      { id: 3, coordinates: rectangle(200, 700), name: "Desk" },
      { id: 4, coordinates: rectangle(700, 700), name: "Lobby", altName: "Main Lobby" },
    ],
  }
  const energyResult: CustomChartResult = {
    columns: [
      { key: "area", label: "Area" },
      { key: "floor", label: "Floor" },
      { key: "consumption", label: "Consumption (Wh)" },
    ],
    rows: [
      { area: " boardroom ", floor: "Floor 1", consumption: 10 },
      { area: "Desk", floor: "Floor 1", consumption: 20 },
      { area: "Desk", floor: "Floor 1", consumption: 30 },
      { area: "Main Lobby", floor: "floor 1", consumption: 40 },
      { area: "Boardroom", floor: "Floor 9", consumption: 50 },
    ],
  }

  it("matches Energy rows to floor-plan areas by floor and area name", () => {
    const positioned = assignAreaIdsByName(energyResult, [namedFloor])
    assert.equal(positioned.columns[0].key, "area_id")
    assert.deepEqual(positioned.rows.map((row) => row.area_id), [1, 2, 3, 4, undefined])
    assert.deepEqual(
      layoutSpaceBubbleAreas(positioned, [namedFloor]).map((point) => point.quadrantIndex),
      [0, 1, 2, 3],
    )
  })

  it("leaves results that already carry area IDs unchanged", () => {
    const spaceResult = makeResult([{ area_id: 1, area: "Boardroom", floor: "Floor 1" }])
    assert.equal(assignAreaIdsByName(spaceResult, [namedFloor]), spaceResult)
  })
})
