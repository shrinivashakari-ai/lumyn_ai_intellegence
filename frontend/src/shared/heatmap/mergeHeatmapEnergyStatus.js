function finiteValue(value) {
  if (value == null || value === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function mergeHeatmapEnergyStatus(state, energyAreas) {
  const byAreaId = new Map(
    (energyAreas ?? [])
      .filter((area) => area?.id != null)
      .map((area) => [String(area.id), area]),
  )

  if (Array.isArray(state.heatmapData?.areas)) {
    state.heatmapData.areas = state.heatmapData.areas.map((area) => {
      const areaId = area.area_id ?? area.id
      const energyArea = byAreaId.get(String(areaId))
      if (!energyArea) return area
      return {
        ...area,
        instantaneous_power: energyArea.instantaneous_power ?? null,
        instantaneous_max_power: energyArea.instantaneous_max_power ?? null,
        load_percentage: energyArea.load_percentage ?? null,
        energy_status: energyArea.instantaneous_power ?? null,
        energy_source: energyArea.energy_source ?? "unknown",
        energy_captured_at: energyArea.energy_captured_at ?? null,
        area_id: areaId,
      }
    })
  }

  if (!state.areaStatus) return
  const selectedEnergyArea = byAreaId.get(String(state.areaStatus.area_id))
  if (!selectedEnergyArea) return

  const power = finiteValue(selectedEnergyArea.instantaneous_power)
  const maxPower = finiteValue(selectedEnergyArea.instantaneous_max_power)
  state.areaStatus.consumption = power ?? "Unknown"
  state.areaStatus.savings =
    power != null && maxPower != null ? maxPower - power : "Unknown"
  state.areaStatus.energy_source = selectedEnergyArea.energy_source ?? "unknown"
  state.areaStatus.energy_captured_at =
    selectedEnergyArea.energy_captured_at ?? null
}
