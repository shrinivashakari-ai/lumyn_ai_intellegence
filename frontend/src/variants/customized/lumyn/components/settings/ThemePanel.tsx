import { useEffect, useMemo, useRef, useState } from "react"
import { Check, Circle, Image as ImageIcon, Layers3, Upload } from "lucide-react"
import { ApplicationInterfaceSwitcher } from "./ApplicationInterfaceSwitcher"
import {
  getImageUploadError,
  IMAGE_UPLOAD_ACCEPT,
} from "../../../../../shared/utils/uploadValidation"
import {
  fetchTheme,
  fetchThemeBackgroundImages,
  selectThemeBackgroundImage,
  themeBackgroundPublicUrl,
  updateHeatmapThemeColors,
  updateApplicationThemeColors,
  uploadThemeBackgroundImage,
  type ThemeBackgroundImage,
} from "../../api/theme"
import { fetchFofpConfig, updateFofpConfig } from "../../api/fofp"
import {
  accentColors,
  buildAccentButtonGradient,
  buildImageBackground,
  defaultThemeDraft,
  fofpMarkerColors,
  gradientOptions,
  isValidThemeColor,
  imageOptions,
  persistAndApplyTheme,
  readStoredThemeDraft,
  resolveSurfaceGlass,
  surfaceStyleOptions,
  type ThemeDraft,
} from "../../lib/theme"

const PRESET_IMAGE_ORDER = ["shore.jpg", "mist.jpg", "coast.jpg"]

function sortBackgroundImages(images: ThemeBackgroundImage[]): ThemeBackgroundImage[] {
  return [...images].sort((a, b) => {
    const aIndex = PRESET_IMAGE_ORDER.indexOf(a.id)
    const bIndex = PRESET_IMAGE_ORDER.indexOf(b.id)
    if (aIndex === -1 && bIndex === -1) return a.label.localeCompare(b.label)
    if (aIndex === -1) return 1
    if (bIndex === -1) return -1
    return aIndex - bIndex
  })
}

function resolveImageUrl(image: ThemeBackgroundImage): string {
  return themeBackgroundPublicUrl(image.path || image.url)
}

function resolveHeatmapColor(
  value: unknown,
  backendDefault: string,
  frontendDefault: string,
  storedColor: string,
): string {
  if (!isValidThemeColor(value)) return storedColor
  return value.toUpperCase() === backendDefault ? frontendDefault : value
}

export function ThemePanel() {
  const [draft, setDraft] = useState<ThemeDraft>(() => readStoredThemeDraft())
  const [applied, setApplied] = useState<ThemeDraft>(() => readStoredThemeDraft())
  const [backendImages, setBackendImages] = useState<ThemeBackgroundImage[]>([])
  const [imagesLoading, setImagesLoading] = useState(false)
  const [imagesError, setImagesError] = useState<string | null>(null)
  const [applyError, setApplyError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const stored = readStoredThemeDraft()
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(stored)
    setApplied(stored)

    let isMounted = true
    void fetchTheme()
      .then((response) => {
        if (!isMounted) return
        const heatmapColors = {
          heatmapLightColor: resolveHeatmapColor(
            response.heatmap_colors.light,
            "#F2FF00",
            defaultThemeDraft.heatmapLightColor,
            stored.heatmapLightColor,
          ),
          heatmapOccupancyColor: resolveHeatmapColor(
            response.heatmap_colors.occupancy,
            "#4318D1",
            defaultThemeDraft.heatmapOccupancyColor,
            stored.heatmapOccupancyColor,
          ),
          heatmapEnergyColor: resolveHeatmapColor(
            response.heatmap_colors.energy,
            "#5D8C00",
            defaultThemeDraft.heatmapEnergyColor,
            stored.heatmapEnergyColor,
          ),
        }
        persistAndApplyTheme({ ...readStoredThemeDraft(), ...heatmapColors })
        setDraft((previous) => ({ ...previous, ...heatmapColors }))
        setApplied((previous) => ({ ...previous, ...heatmapColors }))
      })
      .catch(() => {
        // Keep the locally stored palette when theme settings are unavailable.
      })

    void fetchFofpConfig()
      .then((fofpConfig) => {
        if (!isMounted || !isValidThemeColor(fofpConfig?.marker_color)) return
        const nextTheme = {
          ...readStoredThemeDraft(),
          fofpMarkerColor: fofpConfig.marker_color,
        }
        persistAndApplyTheme(nextTheme)
        setDraft((prev) => {
          return { ...prev, fofpMarkerColor: fofpConfig.marker_color }
        })
        setApplied((prev) => {
          return { ...prev, fofpMarkerColor: fofpConfig.marker_color }
        })
      })
      .catch(() => {
        // The locally stored marker remains available if the backend cannot be reached.
      })

    return () => {
      isMounted = false
    }
  }, [])

  async function loadBackgroundImages(preferredPath?: string) {
    setImagesLoading(true)
    setImagesError(null)
    try {
      const response = await fetchThemeBackgroundImages()
      const images = sortBackgroundImages(response.background_images ?? [])
      setBackendImages(images)

      setDraft((previous) => {
        let matched =
          (preferredPath
            ? images.find((image) => image.path === preferredPath) ||
              images.find((image) => image.id === preferredPath.split("/").pop())
            : undefined) ||
          images.find((image) => image.id === previous.imageId) ||
          images.find((image) => image.path === previous.imagePath)

        if (!matched && previous.imageId && !previous.imageId.includes(".")) {
          matched = images.find((image) =>
            image.id.toLowerCase().startsWith(previous.imageId.toLowerCase()),
          )
        }

        if (!matched) {
          matched =
            images.find((image) => image.selected) ||
            images.find((image) => image.id === "shore.jpg") ||
            images[0]
        }

        if (!matched) return previous

        return {
          ...previous,
          imageId: matched.id,
          imagePath: matched.path,
          imageUrl: resolveImageUrl(matched),
        }
      })
    } catch (error) {
      setImagesError(error instanceof Error ? error.message : "Failed to load background images")
    } finally {
      setImagesLoading(false)
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBackgroundImages()
  }, [])

  const gradientBackground =
    gradientOptions.find((option) => option.id === draft.gradientId)?.background ??
    gradientOptions[0].background

  const fallbackImageBackground =
    imageOptions.find((option) => option.id === draft.imageId)?.background ??
    imageOptions[0].background

  const imageBackground = draft.imageUrl
    ? buildImageBackground(draft.imageUrl)
    : fallbackImageBackground

  const previewBackground =
    draft.backgroundMode === "gradient"
      ? gradientBackground
      : draft.backgroundMode === "image"
        ? imageBackground
        : draft.solidColor

  const previewSurfaceClass = `settings-theme__preview-surface settings-theme__preview-surface--${draft.surfaceStyle}`
  const previewGlass = resolveSurfaceGlass(draft.surfaceStyle)
  const isDirty = JSON.stringify(draft) !== JSON.stringify(applied)
  const accentButtonGradient = buildAccentButtonGradient(draft.accentColor)

  const selectableImages = useMemo(() => {
    if (backendImages.length > 0) return backendImages
    return []
  }, [backendImages])

  function updateDraft(patch: Partial<ThemeDraft>) {
    setDraft((previous) => ({ ...previous, ...patch }))
  }

  async function applyTheme() {
    setApplying(true)
    setApplyError(null)
    try {
      if (draft.backgroundMode === "image" && draft.imagePath) {
        await selectThemeBackgroundImage(draft.imagePath)
      }

      await updateApplicationThemeColors({
        ...(draft.backgroundMode === "solid" ? { background: draft.solidColor } : {}),
        button: draft.accentColor,
      })
      await updateHeatmapThemeColors({
        light: draft.heatmapLightColor,
        occupancy: draft.heatmapOccupancyColor,
        energy: draft.heatmapEnergyColor,
      })

      if (draft.fofpMarkerColor) {
        await updateFofpConfig({ marker_color: draft.fofpMarkerColor })
      }

      persistAndApplyTheme(draft)
      setApplied(draft)
    } catch (error) {
      setApplyError(error instanceof Error ? error.message : "Failed to sync theme with server")
    } finally {
      setApplying(false)
    }
  }

  async function handleBackgroundUpload(file: File | null) {
    if (!file) return
    const validationError = getImageUploadError(file, "background image")
    if (validationError) {
      setUploadError(validationError)
      if (fileInputRef.current) fileInputRef.current.value = ""
      return
    }
    setUploading(true)
    setUploadError(null)
    setImagesError(null)
    try {
      const result = await uploadThemeBackgroundImage(file)
      const uploadedPath = result.background_image.startsWith("/")
        ? result.background_image
        : `/${result.background_image.replace(/^\//, "")}`
      const normalizedPath = uploadedPath.includes("/background_image/")
        ? uploadedPath.slice(uploadedPath.indexOf("/background_image/"))
        : uploadedPath.startsWith("background_image/")
          ? `/${uploadedPath}`
          : uploadedPath

      await loadBackgroundImages(normalizedPath)
      updateDraft({
        backgroundMode: "image",
        imageId: normalizedPath.split("/").pop() ?? normalizedPath,
        imagePath: normalizedPath,
        imageUrl: themeBackgroundPublicUrl(normalizedPath),
      })
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Failed to upload background image")
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  async function resetTheme() {
    setApplyError(null)
    setApplying(true)
    try {
      await updateApplicationThemeColors({
        button: defaultThemeDraft.accentColor,
      })
      await updateHeatmapThemeColors({
        light: defaultThemeDraft.heatmapLightColor,
        occupancy: defaultThemeDraft.heatmapOccupancyColor,
        energy: defaultThemeDraft.heatmapEnergyColor,
      })
      if (defaultThemeDraft.fofpMarkerColor) {
        await updateFofpConfig({ marker_color: defaultThemeDraft.fofpMarkerColor })
      }
      persistAndApplyTheme(defaultThemeDraft)
      setDraft(defaultThemeDraft)
      setApplied(defaultThemeDraft)
    } catch (error) {
      setApplyError(error instanceof Error ? error.message : "Failed to reset theme on server")
    } finally {
      setApplying(false)
    }
  }

  return (
    <section className="settings-theme">
      <div className="settings-theme__header">
        <div>
          <h2 className="settings-about__title">Theme</h2>
          <p className="settings-about__description">
            Personalise the look and feel of your workspace.
          </p>
        </div>
        <div className="settings-theme__header-actions">
          <button type="button" className="settings-theme__ghost-btn" onClick={() => void resetTheme()}>
            Reset to default
          </button>
          <ApplicationInterfaceSwitcher />
          <button
            type="button"
            className="settings-about__save settings-theme__apply-btn"
            onClick={() => void applyTheme()}
            disabled={!isDirty || applying}
            style={{ background: accentButtonGradient }}
          >
            <Check size={16} strokeWidth={2.5} />
            {applying ? "Applying…" : "Apply Theme"}
          </button>
        </div>
      </div>

      {applyError ? <p className="settings-about__error">{applyError}</p> : null}

      <div className="settings-theme__layout">
        <div className="settings-theme__controls">
          <section className="settings-theme__section">
            <div className="settings-theme__section-label">Behind the glass (background)</div>
            <div className="settings-theme__mode-row">
              <button
                type="button"
                className="settings-theme__mode-card"
                data-active={draft.backgroundMode === "gradient"}
                onClick={() => updateDraft({ backgroundMode: "gradient" })}
              >
                <Circle size={14} strokeWidth={1.8} />
                <span>Gradient</span>
              </button>
              <button
                type="button"
                className="settings-theme__mode-card"
                data-active={draft.backgroundMode === "image"}
                onClick={() => updateDraft({ backgroundMode: "image" })}
              >
                <ImageIcon size={14} strokeWidth={1.8} />
                <span>Image</span>
              </button>
              <button
                type="button"
                className="settings-theme__mode-card"
                data-active={draft.backgroundMode === "solid"}
                onClick={() => updateDraft({ backgroundMode: "solid" })}
              >
                <Layers3 size={14} strokeWidth={1.8} />
                <span>Solid</span>
              </button>
            </div>
          </section>

          {draft.backgroundMode === "gradient" ? (
            <section className="settings-theme__section">
              <div className="settings-theme__section-label">Gradient palette</div>
              <div className="settings-theme__swatch-row">
                {gradientOptions.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="settings-theme__swatch-card"
                    data-active={draft.gradientId === option.id}
                    onClick={() => updateDraft({ gradientId: option.id })}
                  >
                    <span
                      className="settings-theme__swatch-fill"
                      style={{ background: option.background }}
                    />
                    <span className="settings-theme__swatch-label">{option.label}</span>
                  </button>
                ))}
              </div>
              <p className="settings-theme__helper-text">
                {gradientOptions.find((option) => option.id === draft.gradientId)?.helper ??
                  "Use gradient presets that fit Lumyn's soft glass aesthetic."}
              </p>
            </section>
          ) : null}

          {draft.backgroundMode === "image" ? (
            <section className="settings-theme__section">
              <div className="settings-theme__section-label">Background images</div>
              {imagesLoading ? (
                <p className="settings-theme__helper-text">Loading background images…</p>
              ) : null}
              {imagesError ? <p className="settings-about__error">{imagesError}</p> : null}
              {uploadError ? <p className="settings-about__error">{uploadError}</p> : null}
              {!imagesLoading && selectableImages.length === 0 && !imagesError ? (
                <p className="settings-theme__helper-text">
                  No background images found yet. Upload one to get started.
                </p>
              ) : null}
              <div className="settings-theme__image-row">
                {selectableImages.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="settings-theme__image-thumb"
                    data-active={draft.imageId === option.id}
                    onClick={() =>
                      updateDraft({
                        imageId: option.id,
                        imagePath: option.path,
                        imageUrl: resolveImageUrl(option),
                      })
                    }
                    style={{
                      backgroundImage: `url("${resolveImageUrl(option)}")`,
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                    }}
                    aria-label={option.label}
                    title={option.label}
                  />
                ))}
                <label className="settings-theme__image-upload">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={IMAGE_UPLOAD_ACCEPT}
                    className="settings-theme__image-upload-input"
                    disabled={uploading}
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null
                      void handleBackgroundUpload(file)
                    }}
                  />
                  <Upload size={16} strokeWidth={2} />
                  <span>{uploading ? "Uploading…" : "Upload"}</span>
                </label>
              </div>
              <p className="settings-theme__helper-text">
                Upload a photo or choose one from the server library, then click Apply Theme.
              </p>
            </section>
          ) : null}

          {draft.backgroundMode === "solid" ? (
            <section className="settings-theme__section">
              <div className="settings-theme__section-label">Solid colour</div>
              <div className="settings-theme__solid-row">
                {accentColors.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="settings-theme__accent-dot"
                    data-active={draft.solidColor === color}
                    onClick={() => updateDraft({ solidColor: color })}
                    style={{ backgroundColor: color }}
                    aria-label={`Solid color ${color}`}
                  />
                ))}
              </div>
              <p className="settings-theme__helper-text">
                Solid colour is saved as the application background colour.
              </p>
            </section>
          ) : null}

          <section className="settings-theme__section">
            <div className="settings-theme__section-label">Accent colour</div>
            <div className="settings-theme__accent-row">
              {accentColors.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="settings-theme__accent-dot"
                  data-active={draft.accentColor === color}
                  onClick={() => updateDraft({ accentColor: color })}
                  style={{ backgroundColor: color }}
                  aria-label={`Accent color ${color}`}
                />
              ))}
            </div>
            <p className="settings-theme__helper-text">
              Used for primary buttons, active states, and highlights.
            </p>
          </section>

          <section className="settings-theme__section">
            <div className="settings-theme__section-label">Surface style</div>
            <div className="settings-theme__surface-row">
              {surfaceStyleOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="settings-theme__surface-card"
                  data-active={draft.surfaceStyle === option.id}
                  onClick={() => updateDraft({ surfaceStyle: option.id })}
                >
                  <span className="settings-theme__surface-title">{option.label}</span>
                  <span className="settings-theme__surface-help">{option.description}</span>
                </button>
              ))}
            </div>
            <p className="settings-theme__helper-text">
              Controls how frosted the glass cards look over the background. Click Apply Theme to
              update the whole workspace.
            </p>
          </section>

        </div>

        <div className="settings-theme__preview-panel">
          <div className="settings-theme__preview-label">Live preview</div>
          <div className="settings-theme__preview-frame" style={{ background: previewBackground }}>
            <div
              className={previewSurfaceClass}
              style={{
                background: previewGlass.background,
                borderColor: previewGlass.border,
                backdropFilter:
                  previewGlass.blur === "0px" ? "none" : `blur(${previewGlass.blur}) saturate(125%)`,
                WebkitBackdropFilter:
                  previewGlass.blur === "0px" ? "none" : `blur(${previewGlass.blur}) saturate(125%)`,
              }}
            >
              <div className="settings-theme__preview-header">
                <span className="settings-theme__preview-brand">
                  Lumyn · Workspace Controls &amp; Preferences
                </span>
                <span className="settings-theme__preview-date">LIVE 11:47</span>
              </div>
              <div className="settings-theme__preview-metrics">
                <div className="settings-theme__preview-metric">
                  <span
                    className="settings-theme__preview-ring"
                    style={{ borderColor: draft.accentColor }}
                  />
                  <span>40%</span>
                </div>
                <div className="settings-theme__preview-metric">
                  <span className="settings-theme__preview-ring" style={{ borderColor: "#9ca3af" }} />
                  <span>30%</span>
                </div>
                <div className="settings-theme__preview-metric">
                  <span className="settings-theme__preview-ring" style={{ borderColor: "#a855f7" }} />
                  <span>50%</span>
                </div>
              </div>
              <div className="settings-theme__preview-card">
                <div className="settings-theme__preview-fofp-row">
                  <span className="settings-theme__preview-fofp-title">Floor Plan Markers</span>
                  <div className="settings-theme__preview-fofp-fixtures">
                    <div className="settings-theme__preview-fofp-item">
                      <span
                        className="settings-theme__preview-fofp-dot"
                        style={{
                          backgroundColor:
                            draft.fofpMarkerColor || defaultThemeDraft.fofpMarkerColor || "#FDD835",
                          boxShadow: `0 0 8px ${
                            draft.fofpMarkerColor || defaultThemeDraft.fofpMarkerColor || "#FDD835"
                          }`,
                        }}
                      />
                      <span>100%</span>
                    </div>
                    <div className="settings-theme__preview-fofp-item">
                      <span
                        className="settings-theme__preview-fofp-dot"
                        style={{
                          backgroundColor:
                            draft.fofpMarkerColor || defaultThemeDraft.fofpMarkerColor || "#FDD835",
                          boxShadow: `0 0 4px ${
                            draft.fofpMarkerColor || defaultThemeDraft.fofpMarkerColor || "#FDD835"
                          }88`,
                          opacity: 0.7,
                        }}
                      />
                      <span>50%</span>
                    </div>
                    <div className="settings-theme__preview-fofp-item">
                      <span className="settings-theme__preview-fofp-dot settings-theme__preview-fofp-dot--off" />
                      <span>Off</span>
                    </div>
                  </div>
                </div>
              </div>
              <div
                className="settings-theme__preview-button"
                style={{ background: accentButtonGradient }}
              >
                Apply
              </div>
            </div>
          </div>
          <p className="settings-theme__preview-caption">
            Preview how glass cards sit over the background for the selected surface style.
          </p>
          <section className="settings-theme__section settings-theme__preview-settings">
            <div className="settings-theme__heatmap-header">
              <div className="settings-theme__section-label">Floor plan colour palettes</div>
              <button
                type="button"
                className="settings-theme__ghost-btn settings-theme__heatmap-default-btn"
                onClick={() => updateDraft({
                  heatmapLightColor: defaultThemeDraft.heatmapLightColor,
                  heatmapOccupancyColor: defaultThemeDraft.heatmapOccupancyColor,
                  heatmapEnergyColor: defaultThemeDraft.heatmapEnergyColor,
                })}
              >
                Use default colors
              </button>
            </div>
            <div className="settings-theme__heatmap-colors">
              <label className="settings-theme__heatmap-color">
                <span>Light</span>
                <span
                  className="settings-theme__heatmap-swatch"
                  style={{ backgroundColor: draft.heatmapLightColor }}
                >
                  <input
                    type="color"
                    value={draft.heatmapLightColor}
                    onChange={(event) => updateDraft({ heatmapLightColor: event.target.value })}
                    aria-label="Light floor plan color"
                  />
                </span>
                <code>{draft.heatmapLightColor.toUpperCase()}</code>
              </label>
              <label className="settings-theme__heatmap-color">
                <span>Occupancy</span>
                <span
                  className="settings-theme__heatmap-swatch"
                  style={{ backgroundColor: draft.heatmapOccupancyColor }}
                >
                  <input
                    type="color"
                    value={draft.heatmapOccupancyColor}
                    onChange={(event) => updateDraft({ heatmapOccupancyColor: event.target.value })}
                    aria-label="Occupancy floor plan color"
                  />
                </span>
                <code>{draft.heatmapOccupancyColor.toUpperCase()}</code>
              </label>
              <label className="settings-theme__heatmap-color">
                <span>Energy</span>
                <span
                  className="settings-theme__heatmap-swatch"
                  style={{ backgroundColor: draft.heatmapEnergyColor }}
                >
                  <input
                    type="color"
                    value={draft.heatmapEnergyColor}
                    onChange={(event) => updateDraft({ heatmapEnergyColor: event.target.value })}
                    aria-label="Energy floor plan color"
                  />
                </span>
                <code>{draft.heatmapEnergyColor.toUpperCase()}</code>
              </label>
            </div>
            <p className="settings-theme__helper-text">
              Choose a base color for each floor-plan view. Click Apply Theme to save and apply the palettes.
            </p>
          </section>
          <section className="settings-theme__section settings-theme__preview-settings">
            <div className="settings-theme__section-label">FOFP Marker Colour</div>
            <div className="settings-theme__fofp-color-grid">
              {fofpMarkerColors.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="settings-fofp__color-dot"
                  data-active={
                    (draft.fofpMarkerColor || defaultThemeDraft.fofpMarkerColor || "#FDD835").toUpperCase() ===
                    color.toUpperCase()
                  }
                  onClick={() => updateDraft({ fofpMarkerColor: color })}
                  style={{
                    backgroundColor: color,
                    border: color === "#FFFFFF" ? "2px solid #d1d5db" : "2px solid #ffffff",
                  }}
                  aria-label={`FOFP marker color ${color}`}
                  title={color}
                />
              ))}
            </div>
            <p className="settings-theme__helper-text">
              Active fixture and glow colour for FOFP light markers on the floor plan.
            </p>
          </section>
        </div>
      </div>
    </section>
  )
}
