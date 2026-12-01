import { getStoredToken } from "./authSession"
import { apiFetch } from "../api/config"

export interface RenderedPdfPage {
  dataUrl: string
  width: number
  height: number
}

export const DEFAULT_PDF_RENDER_SCALE = 1.25
const MAX_CACHED_PAGES = 5

let pdfjsReady: Promise<typeof import("pdfjs-dist")> | null = null
const inflightRenders = new Map<string, Promise<RenderedPdfPage>>()
const renderedPages = new Map<string, RenderedPdfPage>()
const cacheOrder: string[] = []
const failedUrls = new Set<string>()

function cacheKey(url: string, scale: number): string {
  return `${url}::${scale}`
}

function revokeIfBlobUrl(url: string): void {
  if (url.startsWith("blob:")) {
    URL.revokeObjectURL(url)
  }
}

function rememberRendered(key: string, page: RenderedPdfPage): void {
  const existing = renderedPages.get(key)
  if (existing && existing.dataUrl !== page.dataUrl) {
    revokeIfBlobUrl(existing.dataUrl)
  }

  renderedPages.set(key, page)
  const priorIndex = cacheOrder.indexOf(key)
  if (priorIndex >= 0) cacheOrder.splice(priorIndex, 1)
  cacheOrder.push(key)

  while (cacheOrder.length > MAX_CACHED_PAGES) {
    const evicted = cacheOrder.shift()
    if (!evicted) break
    const cached = renderedPages.get(evicted)
    if (cached) revokeIfBlobUrl(cached.dataUrl)
    renderedPages.delete(evicted)
  }
}

async function canvasToDisplayUrl(canvas: HTMLCanvasElement): Promise<string> {
  const blobUrl = await new Promise<string | null>((resolve) => {
    canvas.toBlob(
      (blob) => {
        resolve(blob ? URL.createObjectURL(blob) : null)
      },
      "image/jpeg",
      0.85,
    )
  })

  return blobUrl ?? canvas.toDataURL("image/jpeg", 0.85)
}

async function loadPdfJs() {
  if (!pdfjsReady) {
    pdfjsReady = (async () => {
      const pdfjs = await import("pdfjs-dist")
      const workerModule = await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
      pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default
      return pdfjs
    })()
  }

  return pdfjsReady
}

export function clearPdfRenderCache(url?: string): void {
  if (url) {
    for (const key of [...cacheOrder]) {
      if (!key.startsWith(`${url}::`)) continue
      const cached = renderedPages.get(key)
      if (cached) revokeIfBlobUrl(cached.dataUrl)
      renderedPages.delete(key)
      inflightRenders.delete(key)
      const index = cacheOrder.indexOf(key)
      if (index >= 0) cacheOrder.splice(index, 1)
    }
    failedUrls.delete(url)
    return
  }

  for (const cached of renderedPages.values()) {
    revokeIfBlobUrl(cached.dataUrl)
  }
  renderedPages.clear()
  inflightRenders.clear()
  cacheOrder.length = 0
  failedUrls.clear()
}

export async function renderPdfToDataUrl(
  source: string | Blob,
  scale = DEFAULT_PDF_RENDER_SCALE,
): Promise<RenderedPdfPage> {
  const isBlob = typeof source !== "string"
  const url = isBlob ? "" : source
  if (url && failedUrls.has(url)) {
    throw new Error("Unable to load PDF (404)")
  }

  const key = isBlob ? null : cacheKey(url, scale)
  if (key) {
    const cached = renderedPages.get(key)
    if (cached) return cached

    const inflight = inflightRenders.get(key)
    if (inflight) return inflight
  }

  const task = (async () => {
    const { getDocument } = await loadPdfJs()
    let data: ArrayBuffer
    if (isBlob) {
      data = await source.arrayBuffer()
    } else {
      const token = getStoredToken()
      const response = await apiFetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!response.ok) {
        if (response.status === 404) {
          failedUrls.add(url)
        }
        throw new Error(`Unable to load PDF (${response.status})`)
      }
      data = await response.arrayBuffer()
    }

    const pdf = await getDocument({ data }).promise
    const page = await pdf.getPage(1)
    const baseViewport = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement("canvas")
    canvas.width = viewport.width
    canvas.height = viewport.height
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Unable to render PDF")

    await page.render({ canvasContext: context, viewport }).promise
    const dataUrl = await canvasToDisplayUrl(canvas)

    const rendered: RenderedPdfPage = {
      dataUrl,
      width: baseViewport.width,
      height: baseViewport.height,
    }
    if (key) {
      rememberRendered(key, rendered)
    }
    return rendered
  })()

  if (key) {
    inflightRenders.set(key, task)
  }

  try {
    return await task
  } finally {
    if (key) {
      inflightRenders.delete(key)
    }
  }
}
