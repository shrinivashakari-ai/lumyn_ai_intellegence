import { normalizeLightStatus, normalizeOccupancyStatus, parseLightLevel } from "./lightStatus"
import { getFofpMarkerVisualStyle } from "./fofp/fofpStatusStyles"
import { FOFP_OFF_COLOR } from "./fofp/fofpColorUtils"

describe("parseLightLevel", () => {
  it("never converts missing or invalid readings to 0", () => {
    expect(parseLightLevel(null)).toBeNull()
    expect(parseLightLevel(undefined)).toBeNull()
    expect(parseLightLevel("")).toBeNull()
    expect(parseLightLevel("abc")).toBeNull()
    expect(parseLightLevel(NaN)).toBeNull()
  })

  it("keeps a real 0 and parses numbers/strings", () => {
    expect(parseLightLevel(0)).toBe(0)
    expect(parseLightLevel("45")).toBe(45)
    expect(parseLightLevel(-3)).toBe(0)
  })
})

describe("normalizeLightStatus", () => {
  it("is unknown (null) when there is no confirmed status or level", () => {
    expect(normalizeLightStatus(null, null)).toBeNull()
    expect(normalizeLightStatus(undefined)).toBeNull()
  })

  it("keeps confirmed OFF with level 0", () => {
    expect(normalizeLightStatus(false, 0)).toBe("off")
    expect(normalizeLightStatus("Off", 0)).toBe("off")
  })

  it("derives ON from a positive level", () => {
    expect(normalizeLightStatus(null, 30)).toBe("on")
  })
})

describe("normalizeOccupancyStatus", () => {
  it("keeps unknown/missing as null (never unoccupied)", () => {
    expect(normalizeOccupancyStatus(null)).toBeNull()
    expect(normalizeOccupancyStatus("Unknown")).toBeNull()
    expect(normalizeOccupancyStatus("Unoccupied")).toBe("Unoccupied")
  })
})

describe("getFofpMarkerVisualStyle", () => {
  const config = { shape: "circle", marker_size: 10, marker_color: "#FDD835" }
  const position = (
    light_level: number | null | undefined,
    light_status?: boolean | string | null,
  ) =>
    ({
      zone_id: 1,
      area_id: 1,
      x: 0,
      y: 0,
      shape_size: 10,
      light_level,
      light_status,
    }) as never

  it("renders null/missing as unknown (no OFF colour)", () => {
    for (const level of [null, undefined]) {
      const style = getFofpMarkerVisualStyle(position(level), config)
      expect(style.unknown).toBe(true)
      expect(style.fill).toBe("transparent")
      expect(style.fill).not.toBe(FOFP_OFF_COLOR)
    }
  })

  it("renders a confirmed OFF with level 0 as OFF", () => {
    const style = getFofpMarkerVisualStyle(position(0, "Off"), config)
    expect(style.unknown).toBe(false)
    expect(style.fill).toBe(FOFP_OFF_COLOR)
  })

  it("renders explicit OFF as OFF when the level is unavailable", () => {
    const style = getFofpMarkerVisualStyle(position(null, "Off"), config)
    expect(style.unknown).toBe(false)
    expect(style.fill).toBe(FOFP_OFF_COLOR)
  })

  it("renders explicit ON as ON when the level is unavailable", () => {
    const style = getFofpMarkerVisualStyle(position(null, "On"), config)
    expect(style.unknown).toBe(false)
    expect(style.fill).toBe("#FDD835")
    expect(style.showGlow).toBe(true)
  })

  it("renders a positive level as ON", () => {
    const style = getFofpMarkerVisualStyle(position(70), config)
    expect(style.fill).toBe("#FDD835")
    expect(style.showGlow).toBe(true)
  })
})
