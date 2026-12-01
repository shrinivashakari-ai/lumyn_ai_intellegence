import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { Plus } from "lucide-react"
import { createFloor } from "../../api/floors"
import { getCrudToast } from "../../lib/actionMessages"
import { getSettingsSectionPath } from "../../lib/settingsRoute"
import { renderPdfToDataUrl } from "../../lib/renderPdfToDataUrl"
import { getPdfUploadError } from "../../../../../shared/utils/uploadValidation"
import type { HandshakedProcessor } from "../../types/processor"
import { CreateFloorProcessorCard } from "./CreateFloorProcessorCard"
import { SelectProcessorsDialog } from "./SelectProcessorsDialog"

export function CreateFloorPanel() {
  const navigate = useNavigate()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const localPreviewUrlRef = useRef<string | null>(null)
  const [floorName, setFloorName] = useState("")
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewUsesPdfViewer, setPreviewUsesPdfViewer] = useState(false)
  const [isLoadingPreview, setIsLoadingPreview] = useState(false)
  const [selectedProcessors, setSelectedProcessors] = useState<HandshakedProcessor[]>([])
  const [isProcessorDialogOpen, setIsProcessorDialogOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const handleCancel = () => {
    navigate(getSettingsSectionPath("floor"))
  }

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = event.target.files?.[0] ?? null
    input.value = ""
    if (!file) return
    const validationError = getPdfUploadError(file, "floor plan PDF")
    if (validationError) {
      setSaveError(validationError)
      return
    }
    if (localPreviewUrlRef.current) {
      URL.revokeObjectURL(localPreviewUrlRef.current)
      localPreviewUrlRef.current = null
    }
    setSelectedFile(file)
    setSaveError(null)
    setPreviewUsesPdfViewer(false)
    const isPdf = file?.type === "application/pdf" || file?.name.toLowerCase().endsWith(".pdf")
    setIsLoadingPreview(Boolean(file && isPdf))
    if (file && !isPdf) {
      const url = URL.createObjectURL(file)
      localPreviewUrlRef.current = url
      setPreviewUrl(url)
    } else {
      setPreviewUrl(null)
    }
  }

  useEffect(() => {
    if (
      !selectedFile ||
      (selectedFile.type !== "application/pdf" &&
        !selectedFile.name.toLowerCase().endsWith(".pdf"))
    ) return

    let cancelled = false
    let blobUrl: string | null = null
    renderPdfToDataUrl(selectedFile)
      .then((rendered) => {
        if (!cancelled) {
          setPreviewUrl(rendered.dataUrl)
          setPreviewUsesPdfViewer(false)
          setIsLoadingPreview(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          blobUrl = URL.createObjectURL(selectedFile)
          setPreviewUrl(blobUrl)
          setPreviewUsesPdfViewer(true)
          setIsLoadingPreview(false)
        }
      })

    return () => {
      cancelled = true
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl)
      }
    }
  }, [selectedFile])

  useEffect(() => () => {
    if (localPreviewUrlRef.current) {
      URL.revokeObjectURL(localPreviewUrlRef.current)
    }
  }, [])

  const handleAddProcessors = (processors: HandshakedProcessor[]) => {
    setSelectedProcessors((prev) => {
      const existingIds = new Set(prev.map((processor) => processor.id))
      const merged = [...prev]
      for (const processor of processors) {
        if (!existingIds.has(processor.id)) {
          merged.push({ ...processor, areaIds: [] })
        }
      }
      return merged
    })
  }

  const removeProcessor = (id: number) => {
    setSelectedProcessors((prev) => prev.filter((processor) => processor.id !== id))
  }

  const handleProcessorAreaIds = (processorId: number, areaIds: number[]) => {
    setSelectedProcessors((prev) =>
      prev.map((processor) =>
        processor.id === processorId ? { ...processor, areaIds } : processor,
      ),
    )
  }

  const handleSave = async () => {
    if (!floorName.trim()) {
      setSaveError("Floor name is required")
      return
    }
    if (!selectedFile) {
      setSaveError("Floor document is required")
      return
    }
    if (
      selectedProcessors.length > 0 &&
      selectedProcessors.every((processor) => (processor.areaIds?.length ?? 0) === 0)
    ) {
      setSaveError("Upload area coordinates for each processor before saving")
      return
    }

    setIsSaving(true)
    setSaveError(null)
    try {
      await createFloor({
        floorName: floorName.trim(),
        floorPlan: selectedFile,
        processors: selectedProcessors,
      })
      navigate(getSettingsSectionPath("floor"), {
        state: { actionToast: getCrudToast("Floor", "created") },
      })
    } catch (saveErr) {
      setSaveError(saveErr instanceof Error ? saveErr.message : "Failed to create floor")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <>
      <div className="create-floor">
        <div className="create-floor__intro">
          <h2 className="create-floor__title">Create Floor</h2>
          <p className="create-floor__subtitle">
            Add a floor plan PDF and assign processors with area coordinates.
          </p>
        </div>

        <div className="create-floor__grid">
          <section className="create-floor__card">
            <h3 className="create-floor__card-title">Floor details</h3>

            <label className="create-floor__field">
              <span className="create-floor__label">Floor name</span>
              <input
                type="text"
                className="create-floor__input"
                placeholder="e.g. 6th Floor"
                value={floorName}
                onChange={(event) => setFloorName(event.target.value)}
              />
            </label>

            <div className="create-floor__field">
              <span className="create-floor__label">Floor document (PDF)</span>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="create-floor__file-input"
                onChange={handleFileChange}
                aria-label="Upload floor document PDF"
              />
              <button
                type="button"
                className="create-floor__upload-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Plus size={16} strokeWidth={2.5} />
                Upload floor document
              </button>
            </div>

            <div className="create-floor__preview">
              {isLoadingPreview && selectedFile ? (
                <p className="create-floor__preview-empty">Loading document preview...</p>
              ) : selectedFile && previewUrl ? (
                previewUsesPdfViewer ? (
                  <div className="create-floor__preview-content">
                    <iframe
                      title="Floor plan preview"
                      src={previewUrl}
                      className="create-floor__preview-frame"
                    />
                    <p className="create-floor__preview-name">{selectedFile?.name}</p>
                  </div>
                ) : (
                  <div className="create-floor__preview-content">
                    <img
                      src={previewUrl}
                      alt="Floor plan preview"
                      className="create-floor__preview-image"
                    />
                    <p className="create-floor__preview-name">{selectedFile?.name}</p>
                  </div>
                )
              ) : (
                <p className="create-floor__preview-empty">
                  {selectedFile ? "Unable to preview selected document" : "No document selected"}
                </p>
              )}
            </div>
          </section>

          <section className="create-floor__card">
            <div className="create-floor__card-header">
              <h3 className="create-floor__card-title">Processor</h3>
              <button
                type="button"
                className="create-floor__add-processor"
                onClick={() => setIsProcessorDialogOpen(true)}
              >
                <Plus size={16} strokeWidth={2.5} />
                Add Processor
              </button>
            </div>

            {selectedProcessors.length === 0 ? (
              <div className="create-floor__processor-empty">
                <p>No processors added yet.</p>
              </div>
            ) : (
              <ul className="create-floor__processor-list">
                {selectedProcessors.map((processor) => (
                  <CreateFloorProcessorCard
                    key={processor.id}
                    processor={processor}
                    onRemove={removeProcessor}
                    onAreaIdsUploaded={handleProcessorAreaIds}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>

        {saveError ? (
          <p className="create-floor__form-error" role="alert">
            {saveError}
          </p>
        ) : null}

        <div className="create-floor__footer">
          <button type="button" className="create-floor__cancel" onClick={handleCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="create-floor__save"
            onClick={handleSave}
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>

      <SelectProcessorsDialog
        open={isProcessorDialogOpen}
        onClose={() => setIsProcessorDialogOpen(false)}
        onAdd={handleAddProcessors}
        excludeIds={selectedProcessors.map((processor) => processor.id)}
      />
    </>
  )
}
