import { ArrowLeftRight, LockKeyhole, LockKeyholeOpen } from "lucide-react"
import { useEffect, useState, type ChangeEvent } from "react"
import { usePermissions } from "../../contexts/AuthProfileContext"
import { getStoredToken } from "../../lib/authSession"
import { invalidateThemeSessionCaches } from "../../../../../shared/utils/bootstrapFetchGuards"
import {
  fetchInstallationUiVariantSettings,
  getUiVariant,
  prepareAuthForVariantSwitch,
  prepareUiVariantSwitch,
  readUiVariantLockedLocal,
  patchInstallationUiVariantSettings,
  syncUiVariantToBackend,
  UI_VARIANTS,
  writeUiVariantLockedLocal,
} from "../../../../../utils/uiVariant"
import { remapPathnameForVariant } from "../../../../../utils/variantRouteMap"

type UiVariant = "basic" | "advanced" | "customized"

const UI_VARIANT_LABELS: Record<UiVariant, string> = {
  basic: "Basic",
  advanced: "Advanced",
  customized: "Customized (Lumyn)",
}

export function ApplicationInterfaceSwitcher() {
  const { role } = usePermissions()
  const [variant, setVariant] = useState<UiVariant>(() => getUiVariant())
  const [locked, setLocked] = useState(() => readUiVariantLockedLocal())
  const [loading, setLoading] = useState(true)
  const [switching, setSwitching] = useState(false)
  const [savingLock, setSavingLock] = useState(false)
  const [lockError, setLockError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function loadSettings() {
      if (role !== "Superadmin") {
        setLoading(false)
        return
      }

      const settings = await fetchInstallationUiVariantSettings({
        token: getStoredToken(),
      })
      if (cancelled) return
      if (settings) {
        setLocked(settings.ui_variant_locked)
        writeUiVariantLockedLocal(settings.ui_variant_locked)
        if (
          settings.ui_variant_locked &&
          settings.ui_variant &&
          UI_VARIANTS.includes(settings.ui_variant)
        ) {
          setVariant(settings.ui_variant as UiVariant)
        }
      }
      setLoading(false)
    }

    void loadSettings()
    return () => {
      cancelled = true
    }
  }, [role])

  if (role !== "Superadmin") return null

  async function handleChange(event: ChangeEvent<HTMLSelectElement>) {
    const next = event.target.value as UiVariant
    if (locked || switching || !UI_VARIANTS.includes(next) || next === variant) return

    setSwitching(true)
    prepareUiVariantSwitch(next)
    prepareAuthForVariantSwitch(next)
    invalidateThemeSessionCaches()
    const { pathname, search, hash } = window.location
    const remapped = remapPathnameForVariant(pathname, next)
    if (remapped !== pathname) {
      window.history.replaceState(null, "", `${remapped}${search}${hash}`)
    }
    await syncUiVariantToBackend(next, { token: getStoredToken() })
    window.location.reload()
  }

  async function handleLockToggle() {
    if (loading || savingLock) return

    setSavingLock(true)
    setLockError(null)
    const updatedSettings = await patchInstallationUiVariantSettings(
      {
        ui_variant_locked: !locked,
        ...(!locked ? { ui_variant: variant } : {}),
      },
      { token: getStoredToken() },
    )
    setSavingLock(false)
    if (!updatedSettings) {
      setLockError("Could not save interface lock. Please try again.")
      return
    }

    const nextLocked = !locked
    setLocked(nextLocked)
    writeUiVariantLockedLocal(nextLocked)
  }

  return (
    <div className="settings-interface-switcher">
      <label className="settings-interface-switcher__label" htmlFor="lumyn-application-interface">
        <ArrowLeftRight size={15} strokeWidth={1.8} aria-hidden="true" />
        Application interface
      </label>
      <select
        id="lumyn-application-interface"
        value={variant}
        onChange={handleChange}
        disabled={loading || locked || switching || savingLock}
        aria-label="Application interface"
      >
        {UI_VARIANTS.map((option: UiVariant) => (
          <option key={option} value={option}>
            {UI_VARIANT_LABELS[option]}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="settings-interface-switcher__lock"
        onClick={() => void handleLockToggle()}
        disabled={loading || savingLock || switching}
        aria-label={locked ? "Unlock application interface" : "Lock application interface"}
        title={locked ? "Unlock interface switching" : "Lock the current interface"}
      >
        {locked ? <LockKeyhole size={14} aria-hidden="true" /> : <LockKeyholeOpen size={14} aria-hidden="true" />}
        {savingLock ? "Saving…" : locked ? "Unlock" : "Lock"}
      </button>
      {lockError ? <span className="settings-interface-switcher__error" role="alert">{lockError}</span> : null}
    </div>
  )
}
