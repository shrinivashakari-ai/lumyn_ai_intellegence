import { Download } from "lucide-react"
import { useState } from "react"
import {
  downloadMaintenanceReport,
  isOccupancyReportSelected,
  MAINTENANCE_DEVICE_CATEGORY_OPTIONS,
  MAINTENANCE_DEVICE_OPTIONS,
  onCategoryToggle,
  type MaintenanceDeviceType,
} from "../../api/maintenance"
import { usePermissions } from "../../contexts/AuthProfileContext"
import { isSuperadmin } from "../../lib/permissions"
import { PpmMaintenancePanel } from "./PpmMaintenancePanel"

export function MaintenanceSettingsPanel() {
  const { role } = usePermissions()
  const [selectedTypes, setSelectedTypes] = useState<MaintenanceDeviceType[]>(["devices"])
  const [isDownloading, setIsDownloading] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const occupancyModeSelected = isOccupancyReportSelected(selectedTypes)
  const deviceTypesSelected = selectedTypes.some((type) => type !== "occupancy_mode")
  const canDownload = selectedTypes.length > 0 && !isDownloading

  const handleToggle = (type: MaintenanceDeviceType) => {
    setErrorMessage(null)
    setSelectedTypes((previous) => onCategoryToggle(previous, type))
  }

  const handleDownload = async () => {
    setIsDownloading(true)
    setErrorMessage(null)
    setStatusMessage(null)

    try {
      const result = await downloadMaintenanceReport(selectedTypes)
      setStatusMessage(
        result.warning ?? `Maintenance report "${result.filename}" downloaded successfully.`,
      )
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to download maintenance report",
      )
    } finally {
      setIsDownloading(false)
    }
  }

  if (!isSuperadmin(role)) {
    return null
  }

  return (
    <section className="settings-maintenance">
      <div className="settings-maintenance__header">
        <h2 className="settings-about__title">Maintenance Report</h2>
        <p className="settings-about__description">
          Generate a live report from all processors. Select device categories or area occupancy
          mode.
        </p>
      </div>

      {errorMessage ? <p className="settings-about__error">{errorMessage}</p> : null}
      {statusMessage ? (
        <p className="settings-floor__status settings-maintenance__status">{statusMessage}</p>
      ) : null}

      <div className="settings-maintenance__card">
        <fieldset className="settings-maintenance__categories">
          <legend className="settings-maintenance__field-label">Device Categories</legend>
          <ul className="settings-maintenance__category-list">
            {MAINTENANCE_DEVICE_CATEGORY_OPTIONS.map((option) => (
              <li key={option.value}>
                <label
                  className={
                    occupancyModeSelected || isDownloading
                      ? "settings-maintenance__category settings-maintenance__category--disabled"
                      : "settings-maintenance__category"
                  }
                >
                  <input
                    type="checkbox"
                    className="settings-maintenance__category-input"
                    checked={selectedTypes.includes(option.value)}
                    disabled={occupancyModeSelected || isDownloading}
                    onChange={() => handleToggle(option.value)}
                  />
                  <span>{option.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>

        <div className="settings-maintenance__occupancy">
          <label
            className={
              deviceTypesSelected || isDownloading
                ? "settings-maintenance__category settings-maintenance__category--disabled"
                : "settings-maintenance__category"
            }
          >
            <input
              type="checkbox"
              className="settings-maintenance__category-input"
              checked={occupancyModeSelected}
              disabled={deviceTypesSelected || isDownloading}
              onChange={() => handleToggle("occupancy_mode")}
            />
            <span>
              {MAINTENANCE_DEVICE_OPTIONS.find((option) => option.value === "occupancy_mode")
                ?.label ?? "Occupancy Mode"}
            </span>
          </label>
          {occupancyModeSelected ? (
            <p className="settings-maintenance__occupancy-help">
              Occupancy mode reports may take a few minutes to complete.
            </p>
          ) : null}
        </div>

        <div className="settings-maintenance__actions">
          <button
            type="button"
            className="settings-processors__btn settings-processors__btn--primary settings-maintenance__download"
            disabled={!canDownload}
            onClick={() => void handleDownload()}
          >
            <Download size={15} strokeWidth={2} />
            {isDownloading ? "Preparing Report…" : "Download Report"}
          </button>
        </div>
      </div>
      <PpmMaintenancePanel />
    </section>
  )
}
