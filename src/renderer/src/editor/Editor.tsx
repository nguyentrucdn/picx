import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  DEFAULT_EDITS,
  PRESETS,
  PRESET_LABELS,
  lookOf,
  normalizeEdits,
  outputSize,
  outputToSource,
  photoSize,
  sameLook,
  turnEdits,
  withLook,
  type Adjustment,
  type CropRect,
  type EditParams,
  type FaceSpot,
  type Sticker
} from '@shared/edits'
import type { ClipItem, MediaItem } from '@shared/types'
import { Confirm } from '../components/Confirm'
import { useNote } from '../lib/useNote'
import { useApp } from '../store'
import { autoLookOf } from './auto'
import { renderFullRes } from './exportImage'
import { copiedLook, copyLook } from './batch'
import { CropOverlay } from './CropOverlay'
import { fitAspect } from './cropMath'
import { ExportDialog } from './ExportDialog'
import { Histogram } from './Histogram'
import { EditHistory } from './history'
import { MyPresets } from './MyPresets'
import { lastTab, type EditorTab } from './editorTab'
import { PanelTabs } from './PanelTabs'
import { Section } from './Section'
import { AreasPanel } from './AreasPanel'
import { AreaOverlay } from './AreaOverlay'
import type { BrushState } from './areas'
import { CurvesEditor } from './CurvesEditor'
import { HueMixer, RangeSlider } from './HueMixer'
import { loadStyled, styleTarget } from './styled'
import {
  loadColorized,
  loadDeblurred,
  loadDepth,
  loadRestored,
  loadErasure,
  loadMask,
  loadReplacePhoto,
  maskKey,
  needsDepth,
  prepareAi,
  replacePhotosOf,
  type Patch
} from './aiResults'
import { sizeText } from './aiParts'
import { StylesPanel } from './StylesPanel'
import { DownloadRow } from './ModelGate'
import { useStyleModels } from './useStyleModels'
import { isBuiltinStyle, type ModelInfo } from '@shared/models'
import { drawMarks, photoAt, prepareStickers, stickerFrame, upright, withMarks } from './marks'
import { StickerOverlay } from './StickerOverlay'
import { accessory, placeAccessory } from './accessories'
import { EditRenderer } from './renderer'
import { Slider } from './Slider'
import { ToolOverlay, ToolPanel, type ToolState } from './tools'

const PREVIEW_MAX = 4096
const SAVE_PREVIEW_MAX = 2048
const ASPECTS: { label: string; value: number | 'original' | null }[] = [
  { label: 'Free', value: null },
  { label: 'Original', value: 'original' },
  { label: '1:1', value: 1 },
  { label: '4:3', value: 4 / 3 },
  { label: '3:4', value: 3 / 4 },
  { label: '3:2', value: 3 / 2 },
  { label: '2:3', value: 2 / 3 },
  { label: '16:9', value: 16 / 9 },
  { label: '9:16', value: 9 / 16 }
]
const LIGHT: [Adjustment, string][] = [
  ['exposure', 'Exposure'],
  ['contrast', 'Contrast'],
  ['highlights', 'Highlights'],
  ['shadows', 'Shadows'],
  ['whites', 'Whites'],
  ['blacks', 'Blacks']
]
const COLOR: [Adjustment, string][] = [
  ['temperature', 'Temperature'],
  ['tint', 'Tint'],
  ['vibrance', 'Vibrance'],
  ['saturation', 'Saturation']
]
const DETAIL: [Adjustment, string][] = [
  ['clarity', 'Clarity'],
  ['sharpness', 'Sharpness'],
  ['noise', 'Noise reduction'],
  ['vignette', 'Vignette']
]

/** Load a picx:// image as an ImageBitmap no larger than `max` on its long side (CORS-clean for WebGL). */
export async function loadBitmap(src: string, max: number): Promise<ImageBitmap> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.decoding = 'async'
  img.src = src
  await img.decode()
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
  return createImageBitmap(img, {
    resizeWidth: Math.max(1, Math.round(img.naturalWidth * s)),
    resizeHeight: Math.max(1, Math.round(img.naturalHeight * s)),
    resizeQuality: 'high',
    premultiplyAlpha: 'none'
  })
}

/** `target`: the photo, as picx://styled/ names it (styleTarget); needed to draw an AI style. */
/** A picture with transparent parts, on white (JPEG has no transparency; black would be the default). */
function onWhite(c: OffscreenCanvas): OffscreenCanvas {
  const out = new OffscreenCanvas(c.width, c.height)
  const g = out.getContext('2d')!
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, out.width, out.height)
  g.drawImage(c, 0, 0)
  return out
}

export async function renderToJpeg(
  source: ImageBitmap,
  p: EditParams,
  maxSide: number,
  target: string | null = null,
  quality = 0.9,
  /** Fail instead of saving without an AI result the edits need (bulk changes). */
  strict = false
): Promise<Uint8Array> {
  const styled = await loadStyled(target, p.style)
  // built-in styles need no AI picture (null); an AI style that couldn't be made is a failure
  if (strict && styled && !('image' in styled))
    throw new Error('PICX_AI_FAILED: The style couldn’t be made.')
  const out = outputSize(source.width, source.height, p)
  const s = Math.min(1, maxSide / Math.max(out.w, out.h))
  const canvas = new OffscreenCanvas(1, 1)
  const r = new EditRenderer(canvas)
  let free = (): void => undefined
  try {
    r.setSource(source, source.width, source.height)
    if (styled && 'image' in styled) r.setStyled(styled.image)
    free = await prepareAi(r, target, p, strict)
    const w = Math.max(1, Math.round(out.w * s))
    const h = Math.max(1, Math.round(out.h * s))
    r.render(p, w, h)
    r.verifyOutput(w, h)
    const blob = await onWhite(
      await withMarks(canvas, p, source.width, source.height)
    ).convertToBlob({
      type: 'image/jpeg',
      quality
    })
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    r.dispose()
    if (styled && 'image' in styled) styled.image.close()
    free()
  }
}

/**
 * A picture an AI model makes from the whole photo (depth, shake fixed), loaded while `key` names a ready model (''
 * for none) and kept once made, so turning a slider back up is instant. `give` hands it to the renderer.
 */
function useAiPicture(
  key: string,
  target: string | null,
  load: () => Promise<{ image: ImageBitmap } | { missing: string } | { error: string } | null>,
  on: { give(img: ImageBitmap | null): void; ready(): void; failed(): void }
): { image: React.MutableRefObject<ImageBitmap | null>; making: boolean } {
  const image = useRef<ImageBitmap | null>(null)
  const madeFor = useRef('')
  const [making, setMaking] = useState(false)
  useEffect(() => {
    if (!key || madeFor.current === `${key}|${target}`) return
    madeFor.current = `${key}|${target}`
    image.current?.close()
    image.current = null
    on.give(null)
    let alive = true
    setMaking(true)
    void load().then((r) => {
      if (alive) setMaking(false)
      if (!r) return
      if (!alive) {
        if ('image' in r) r.image.close()
        return
      }
      if ('image' in r) {
        image.current = r.image
        on.give(r.image)
        on.ready()
      } else on.failed()
    })
    return () => {
      alive = false
      madeFor.current = ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, target])
  useEffect(() => () => image.current?.close(), [])
  return { image, making }
}

/** Edit a library photo, or a picture of the Clipboard page (whose edits stay with it, out of the library). */
export function Editor(props: { item: MediaItem } | { clip: ClipItem }): React.JSX.Element {
  const clip = 'clip' in props ? props.clip : null
  const item = 'item' in props ? props.item : null
  const key = clip ? clip.id : item!.id
  const name = clip ? 'Clipboard picture' : item!.name
  const closeLibrary = useApp((s) => s.closeEditor)
  const close = (saved?: { id: number; version: number }): void =>
    clip ? useApp.setState({ editingClip: null }) : closeLibrary(saved)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<EditRenderer | null>(null)
  const source = useRef<ImageBitmap | null>(null)
  const history = useRef(new EditHistory<EditParams>(DEFAULT_EDITS))
  const [params, setParams] = useState<EditParams>(DEFAULT_EDITS)
  const [, bump] = useState(0)
  const [, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lost, setLost] = useState(false)
  const [canvasKey, setCanvasKey] = useState(0)
  const [before, setBefore] = useState(false)
  const [crop, setCrop] = useState<{ rect: CropRect; aspect: number | 'original' | null } | null>(
    null
  )
  const [tools, setTools] = useState<ToolState>({ tool: null, size: 0.02, color: '#ff3b30' })
  const marksCanvas = useRef<HTMLCanvasElement>(null)
  const [saving, setSaving] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [note, showNote] = useNote()
  const [exporting, setExporting] = useState(false)
  const [box, setBox] = useState({ w: 800, h: 600 })
  const [tab, setTab] = useState<EditorTab>(lastTab)
  const [areaId, setAreaId] = useState<string | null>(null)
  const [areaBrush, setAreaBrush] = useState<BrushState>({ mode: null, size: 0.04 })
  const [showArea, setShowArea] = useState(false)
  /** Waiting for a click on the photo: where Lens blur should be sharp. */
  const [picking, setPicking] = useState<'focus' | null>(null)
  /** Tap to select areas: which of the model's three candidates is shown (0 smallest), by area id. */
  const [picks, setPicks] = useState<Record<string, number>>({})
  const [sticker, setSticker] = useState<number | null>(null)
  /** Faces on this photo, asked for once, the first time an accessory is put on. */
  const faces = useRef<{ target: string; spots: Promise<FaceSpot[]> } | null>(null)
  const [finding, setFinding] = useState<string | null>(null)
  /** Bumped when stickers' pictures finish loading, to draw them. */
  const [, setArtReady] = useState(0)
  const models = useStyleModels()
  const styleTo = clip ? styleTarget(`picx://clip/${clip.id}`) : String(item!.id)
  /** The AI style's picture in the renderer, and what it is of; or why there is none. */
  const styled = useRef<{ key: string; image: ImageBitmap | null }>({ key: '', image: null })
  const [styleMissing, setStyleMissing] = useState<string | null>(null)

  const apply = useCallback((next: EditParams, key?: string) => {
    history.current.set(next, key)
    setParams(next)
  }, [])
  const commit = useCallback(() => history.current.commit(), [])
  const undo = useCallback(() => setParams(history.current.undo()), [])
  const redo = useCallback(() => setParams(history.current.redo()), [])

  // Load saved edits and the image (fast preview first, then a sharper full-resolution source).
  useEffect(() => {
    let alive = true
    // Unique per open: the file may have changed since an earlier open, and Chromium caches by URL.
    const openedAt = Date.now()
    ;(async () => {
      try {
        const saved = clip
          ? clip.edits
            ? { params: clip.edits, derivativesReady: true }
            : null
          : await window.picx.getEdits(item!.id)
        const initial = saved ? normalizeEdits(saved.params) : DEFAULT_EDITS
        history.current = new EditHistory(initial)
        if (!alive) return
        setParams(initial)
        const preview = await loadBitmap(
          clip
            ? `picx://clip/${clip.id}?original=1&open=${openedAt}`
            : `picx://preview/${item!.id}?edited=0&open=${openedAt}`,
          PREVIEW_MAX
        )
        if (!alive) return
        source.current = preview
        renderer.current?.setSource(preview, preview.width, preview.height)
        setReady(true)
        if (clip) return // the picture itself: nothing sharper to come
        if (saved && !saved.derivativesReady) {
          // The file changed on disk (or the cache was cleared): rebuild the edited thumb/preview.
          const jpeg = await renderToJpeg(preview, initial, SAVE_PREVIEW_MAX, String(item!.id))
          if (!alive) return
          const version = await window.picx.saveEdits(item!.id, initial, jpeg)
          useApp.setState({ lastEdit: { id: item!.id, version } })
        }
        const full = await loadBitmap(
          `picx://fullres/${item!.id}?open=${openedAt}`,
          Math.min(PREVIEW_MAX, renderer.current?.maxTextureSize || PREVIEW_MAX)
        )
        if (!alive) return
        const previous = source.current
        source.current = full
        renderer.current?.setSource(full, full.width, full.height)
        if (previous && previous !== full) previous.close() // the GPU copy was replaced; free the pixels
        bump((n) => n + 1)
      } catch {
        if (alive && !source.current) setError('This photo couldn’t be opened for editing.')
      }
    })()
    return () => {
      alive = false
      source.current?.close()
      source.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // (Re)create the renderer when a canvas mounts (a fresh one after a lost context: a canvas whose
  // context was lost cannot get a working one back).
  useEffect(() => {
    if (!canvas.current) return
    try {
      const r = new EditRenderer(canvas.current)
      r.onContextLost(() => setLost(true))
      r.onContextRestored(() => {
        setLost(false)
        bump((n) => n + 1)
      })
      if (source.current) r.setSource(source.current, source.current.width, source.current.height)
      if (styled.current.image) r.setStyled(styled.current.image)
      for (const [id, m] of aiMasks.current) if (m.image) r.setAreaMask(id, m.image)
      for (const [id, m] of patches.current) if (m.patch) r.setErasure(id, m.patch)
      if (colorized.current.image) r.setColorized(colorized.current.image)
      if (depthPic.image.current) r.setDepth(depthPic.image.current)
      if (sharpPic.image.current) r.setDeblurred(sharpPic.image.current)
      if (facePic.image.current) r.setRestored(facePic.image.current)
      for (const [m, x] of replacePics.current) if (x.image) r.setReplacePhoto(m, x.image)
      renderer.current = r
      setLost(false)
      bump((n) => n + 1)
      return () => r.dispose()
    } catch {
      setError('This computer’s graphics can’t run the editor.')
      return undefined
    }
  }, [canvasKey])

  // An AI style: fetch the photo as its model made it (the engine may take a few seconds the first time).
  const aiStyle = params.style && !isBuiltinStyle(params.style.id) ? params.style : null
  const modelReady = aiStyle
    ? models.some((m) => m.entry.id === aiStyle.id && m.state.kind === 'ready')
    : false
  const styleKey = aiStyle ? `${aiStyle.id}|${aiStyle.ref ?? ''}|${modelReady}` : ''
  useEffect(() => {
    if (styleKey === styled.current.key) return
    styled.current.image?.close()
    styled.current = { key: styleKey, image: null }
    renderer.current?.setStyled(null)
    bump((n) => n + 1)
    if (!aiStyle) return
    let alive = true
    void loadStyled(styleTo, aiStyle).then((r) => {
      if (!r) return
      if (!alive || styled.current.key !== styleKey) {
        if ('image' in r) r.image.close()
        return
      }
      if ('image' in r) {
        styled.current.image = r.image
        renderer.current?.setStyled(r.image)
        bump((n) => n + 1)
      } else if ('missing' in r && r.missing === 'model') setStyleMissing(styleKey)
      else showNote('This style couldn’t be made for this photo')
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleKey, styleTo])
  useEffect(() => () => styled.current.image?.close(), [])

  // AI areas: each one's mask, made by the engine the first time (seconds); kept by area id.
  const aiMasks = useRef(new Map<string, { key: string; image: ImageBitmap | null }>())
  const [aiState, setAiState] = useState<Record<string, 'finding' | 'missing' | 'error'>>({})
  const readyModel = (id: string): boolean =>
    models.some((m) => m.entry.id === id && m.state.kind === 'ready')
  const aiKey = params.areas
    .filter((a) => a.kind === 'ai' && a.ai && (!a.ai.points || a.ai.points.length))
    .map((a) => `${a.id}:${maskKey(a)}:${readyModel(a.ai!.model)}`)
    .join(',')
  useEffect(() => {
    const live = new Set<string>()
    const set = (id: string, v: 'finding' | 'missing' | 'error' | null): void =>
      setAiState((s) => {
        const next = { ...s }
        if (v) next[id] = v
        else delete next[id]
        return next
      })
    for (const part of aiKey ? aiKey.split(',') : []) {
      const id = part.slice(0, part.indexOf(':'))
      const key = part.slice(id.length + 1)
      live.add(id)
      const had = aiMasks.current.get(id)
      if (had?.key === key) continue
      had?.image?.close()
      aiMasks.current.set(id, { key, image: null })
      renderer.current?.setAreaMask(id, null)
      const area = params.areas.find((a) => a.id === id)
      if (!area || !styleTo) continue
      set(id, 'finding')
      void loadMask(styleTo, area).then((r) => {
        const now = aiMasks.current.get(id)
        if (now?.key !== key) {
          if ('image' in r) r.image.close()
          return
        }
        if ('image' in r) {
          now.image = r.image
          renderer.current?.setAreaMask(id, r.image)
          const pick = r.pick
          if (pick !== undefined) setPicks((s) => ({ ...s, [id]: pick }))
          set(id, null)
          bump((n) => n + 1)
        } else if ('missing' in r) set(id, 'missing')
        else {
          set(id, 'error')
          showNote('This part couldn’t be found on this photo')
        }
      })
    }
    for (const [id, m] of aiMasks.current)
      if (!live.has(id)) {
        m.image?.close()
        aiMasks.current.delete(id)
        renderer.current?.setAreaMask(id, null)
        set(id, null)
      }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiKey, styleTo])
  useEffect(() => () => aiMasks.current.forEach((m) => m.image?.close()), [])

  // Erasures: each one's patch, made by the engine the first time (seconds); kept by erasure id.
  const patches = useRef(
    new Map<string, { key: string; image: ImageBitmap | null; patch?: Patch }>()
  )
  const [erasing, setErasing] = useState<Set<string>>(new Set())
  const eraseReady = models.some((m) => m.entry.use === 'erase' && m.state.kind === 'ready')
  const eraseKey = params.erasures.map((e) => `${e.id}:${eraseReady}`).join(',')
  useEffect(() => {
    const live = new Set<string>()
    const mark = (id: string, on: boolean): void =>
      setErasing((s) => {
        const next = new Set(s)
        if (on) next.add(id)
        else next.delete(id)
        return next
      })
    for (const e of params.erasures) {
      const key = `${e.id}:${eraseReady}`
      live.add(e.id)
      const had = patches.current.get(e.id)
      if (had?.key === key) continue
      had?.image?.close()
      patches.current.set(e.id, { key, image: null })
      renderer.current?.setErasure(e.id, null)
      if (!styleTo || !eraseReady) continue
      mark(e.id, true)
      void loadErasure(styleTo, e).then((r) => {
        const now = patches.current.get(e.id)
        mark(e.id, false)
        if (now?.key !== key) {
          if ('image' in r) r.image.close()
          return
        }
        if ('image' in r) {
          now.image = r.image
          now.patch = r
          renderer.current?.setErasure(e.id, r)
          bump((n) => n + 1)
        } else showNote('This couldn’t be erased')
      })
    }
    for (const [id, m] of patches.current)
      if (!live.has(id)) {
        m.image?.close()
        patches.current.delete(id)
        renderer.current?.setErasure(id, null)
        mark(id, false)
      }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eraseKey, styleTo])
  useEffect(() => () => patches.current.forEach((m) => m.image?.close()), [])

  // Colourise: the photo as the colourise model coloured it (made the first time, seconds).
  const colorModel =
    models.find(
      (m) => m.listed && m.supported && m.entry.use === 'colorize' && m.state.kind === 'ready'
    ) ??
    models.find((m) => m.listed && m.supported && m.entry.use === 'colorize') ??
    null
  const colorKey =
    params.colorize > 0 && colorModel?.state.kind === 'ready' ? colorModel.entry.id : ''
  const colorized = useRef<{ key: string; image: ImageBitmap | null }>({ key: '', image: null })
  useEffect(() => {
    if (colorized.current.key === colorKey) return
    colorized.current.image?.close()
    colorized.current = { key: colorKey, image: null }
    renderer.current?.setColorized(null)
    bump((n) => n + 1)
    if (!colorKey) return
    let alive = true
    void loadColorized(styleTo, { ...params, colorize: 1 }).then((r) => {
      if (!r) return
      if (!alive || colorized.current.key !== colorKey) {
        if ('image' in r) r.image.close()
        return
      }
      if ('image' in r) {
        colorized.current.image = r.image
        renderer.current?.setColorized(r.image)
        bump((n) => n + 1)
      } else showNote('This photo couldn’t be colourised')
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorKey, styleTo])
  useEffect(() => () => colorized.current.image?.close(), [])

  // Depth (lens blur, haze, near/far areas) and the photo with shake fixed: each made once per photo by its model.
  const readyOf = (use: string): ModelInfo | null =>
    models.find(
      (m) => m.listed && m.supported && m.entry.use === use && m.state.kind === 'ready'
    ) ?? null
  const offerOf = (use: string): ModelInfo | null =>
    readyOf(use) ?? models.find((m) => m.listed && m.supported && m.entry.use === use) ?? null
  const depthModel = offerOf('depth')
  const sharpModel = offerOf('deblur')
  const faceModel = offerOf('restore')
  const faceKey = params.restore > 0 && readyOf('restore') ? readyOf('restore')!.entry.id : ''
  const depthKey = needsDepth(params) && readyOf('depth') ? readyOf('depth')!.entry.id : ''
  const sharpKey = params.deblur > 0 && readyOf('deblur') ? readyOf('deblur')!.entry.id : ''
  const depthPic = useAiPicture(depthKey, styleTo, () => loadDepth(styleTo), {
    give: (img) => renderer.current?.setDepth(img),
    ready: () => bump((n) => n + 1),
    failed: () => showNote('How far away things are couldn’t be worked out for this photo')
  })
  const sharpPic = useAiPicture(sharpKey, styleTo, () => loadDeblurred(styleTo), {
    give: (img) => renderer.current?.setDeblurred(img),
    ready: () => bump((n) => n + 1),
    failed: () => showNote('Shake couldn’t be fixed on this photo')
  })
  const facePic = useAiPicture(faceKey, styleTo, () => loadRestored(styleTo), {
    give: (img) => renderer.current?.setRestored(img),
    ready: () => bump((n) => n + 1),
    failed: () => showNote('Faces couldn’t be restored on this photo')
  })
  const making = { depth: depthPic.making, deblur: sharpPic.making, restore: facePic.making }

  // Other library photos shown in areas (Replace › Photo), by media id.
  const replacePics = useRef(new Map<number, { image: ImageBitmap | null }>())
  const replaceKey = replacePhotosOf(params).join(',')
  useEffect(() => {
    const want = new Set(replaceKey ? replaceKey.split(',').map(Number) : [])
    for (const m of want) {
      if (replacePics.current.has(m)) continue
      const slot: { image: ImageBitmap | null } = { image: null }
      replacePics.current.set(m, slot)
      void loadReplacePhoto(m).then((r) => {
        if (replacePics.current.get(m) !== slot) {
          if ('image' in r) r.image.close()
          return
        }
        if ('image' in r) {
          slot.image = r.image
          renderer.current?.setReplacePhoto(m, r.image)
          bump((n) => n + 1)
        } else showNote('That photo couldn’t be opened')
      })
    }
    for (const [m, x] of replacePics.current)
      if (!want.has(m)) {
        x.image?.close()
        replacePics.current.delete(m)
        renderer.current?.setReplacePhoto(m, null)
      }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replaceKey])
  useEffect(() => () => replacePics.current.forEach((x) => x.image?.close()), [])

  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setBox({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  // While cropping or using a tool on the photo, it is shown without its border, so the photo fills the canvas the tools map to.
  const editing = !!crop || !!tools.tool || tab === 'areas'
  const area = tab === 'areas' ? (params.areas.find((a) => a.id === areaId) ?? null) : null
  const shown: EditParams = before
    ? DEFAULT_EDITS
    : editing
      ? { ...params, crop: crop ? null : params.crop, border: { ...params.border, width: 0 } }
      : params
  const src = source.current
  const out = src ? outputSize(src.width, src.height, shown) : { w: 1, h: 1 }
  const fit = Math.min((box.w - 40) / out.w, (box.h - 40) / out.h, 1)
  const cssW = Math.max(1, Math.floor(out.w * fit))
  const cssH = Math.max(1, Math.floor(out.h * fit))

  useEffect(() => {
    const r = renderer.current
    if (!r || !src || lost) return
    const dpr = window.devicePixelRatio || 1
    const [w, h] = [Math.round(cssW * dpr), Math.round(cssH * dpr)]
    r.render(shown, w, h, { showArea: area && showArea ? area.id : undefined })
    const m = marksCanvas.current
    const ctx = m?.getContext('2d')
    if (m && ctx && canvas.current) {
      m.width = w // also clears it
      m.height = h
      drawMarks(ctx, canvas.current, shown, src.width, src.height, w, h)
    }
  })

  useEffect(() => {
    let alive = true
    prepareStickers(params).then((fresh) => alive && fresh && setArtReady((n) => n + 1))
    return () => {
      alive = false
    }
  }, [params])
  const addSticker = (t: Pick<Sticker, 'kind' | 'id'>): void => {
    if (!src || params.stickers.length >= 100) return
    const [x, y] = outputToSource(src.width, src.height, params, 0.5, 0.5)
    const draft: Sticker = { ...t, x, y, size: 0.2, angle: 0, flip: false }
    const at = photoAt(src.width, src.height, params, out.w, out.h)
    const placed = { ...draft, ...upright(stickerFrame(src.width, src.height, draft, at)) }
    setTools({ ...tools, tool: null })
    setSticker(params.stickers.length)
    apply({ ...params, stickers: [...params.stickers, placed] })
  }
  const faceFun = async (id: string): Promise<void> => {
    const rule = accessory(id)?.anchor
    if (!src || !rule) return
    const isIt = (t: Sticker): boolean => t.kind === 'art' && t.id === id
    if (params.stickers.some(isIt)) {
      setSticker(null)
      apply({ ...params, stickers: params.stickers.filter((t) => !isIt(t)) })
      return
    }
    const target = styleTo ?? ''
    if (faces.current?.target !== target)
      faces.current = {
        target,
        spots: target ? window.picx.findFaces(target).catch(() => []) : Promise.resolve([])
      }
    setFinding(id)
    const spots = await faces.current.spots
    setFinding(null)
    let placed = spots.flatMap((f) => placeAccessory(f, id, rule, src.width, src.height))
    if (!placed.length) {
      showNote('No faces found; drag it where you like')
      const [x, y] = outputToSource(src.width, src.height, params, 0.5, 0.5)
      const draft: Sticker = { kind: 'art', id, x, y, size: 0.3, angle: 0, flip: false }
      const at = photoAt(src.width, src.height, params, out.w, out.h)
      placed = [{ ...draft, ...upright(stickerFrame(src.width, src.height, draft, at)) }]
    }
    const now = history.current.current // edits may have changed while the faces were found
    setTools({ ...tools, tool: null })
    setSticker(placed.length === 1 ? now.stickers.length : null)
    apply({ ...now, stickers: [...now.stickers, ...placed].slice(0, 100) })
  }
  /** The distance (0 near … 1 far) at this place on the original photo; null while there is no depth. */
  const focusAt = (x: number, y: number): number | null => {
    const n = renderer.current?.nearnessAt(x, y)
    return n == null ? null : 1 - n
  }
  const setAdjust = (k: Adjustment, v: number): void =>
    apply({ ...params, [k]: v, preset: null }, k)
  const choosePreset = (id: string): void => {
    apply(withLook(params, PRESETS[id], id))
  }
  const auto = (): void => {
    if (!source.current) return
    const next = withLook(params, autoLookOf(source.current))
    if (sameLook(lookOf(next), lookOf(params))) showNote('Nothing to fix')
    else apply(next)
  }
  const rotate = (d: 1 | -1): void => {
    const { perspH, perspV } = turnEdits(params, d)
    apply({
      ...params,
      rotate90: ((params.rotate90 + d + 4) % 4) as 0 | 1 | 2 | 3,
      crop: null,
      perspH,
      perspV
    })
  }
  const flip = (axis: 'H' | 'V'): void => {
    const c = params.crop
    const mirrored = c && (axis === 'H' ? { ...c, x: 1 - c.x - c.w } : { ...c, y: 1 - c.y - c.h })
    const persp =
      axis === 'H'
        ? { perspH: params.perspH ? -params.perspH : 0 }
        : { perspV: params.perspV ? -params.perspV : 0 }
    apply({ ...params, [`flip${axis}`]: !params[`flip${axis}`], crop: mirrored, ...persp })
  }
  const frameAspect = src
    ? photoSize(src.width, src.height, { ...params, crop: null }).w /
      photoSize(src.width, src.height, { ...params, crop: null }).h
    : 1
  const cropAspect = crop?.aspect === 'original' ? frameAspect : (crop?.aspect ?? null)
  const startCrop = (): void => {
    setTools({ ...tools, tool: null })
    setCrop({ rect: params.crop ?? { x: 0, y: 0, w: 1, h: 1 }, aspect: null })
  }
  const applyCrop = (): void => {
    if (!crop) return
    const r = crop.rect
    apply({
      ...params,
      crop: r.x <= 0.001 && r.y <= 0.001 && r.w >= 0.999 && r.h >= 0.999 ? null : r
    })
    setCrop(null)
  }

  /** Crop is on while its tab is open: opening the tab starts cropping, leaving it applies the crop. */
  const openTab = (t: EditorTab): void => {
    if (t === tab) return
    if (tab === 'crop' && crop) applyCrop()
    setTools({ ...tools, tool: null })
    setPicking(null)
    if (t === 'crop') startCrop()
    setTab(t)
  }

  const save = async (): Promise<void> => {
    if (!history.current.dirty) return close()
    if (!source.current) return
    setSaving(true)
    try {
      if (clip) {
        // the whole picture, with its edits; none left: back to as copied
        const none = JSON.stringify(normalizeEdits(params)) === JSON.stringify(DEFAULT_EDITS)
        const png = none
          ? null
          : (await renderFullRes(`picx://clip/${clip.id}?original=1`, params, null)).bytes
        await window.picx.clipSaveEdits(clip.id, none ? null : params, png)
        return close()
      }
      const jpeg = await renderToJpeg(source.current, params, SAVE_PREVIEW_MAX, String(item!.id))
      const version = await window.picx.saveEdits(item!.id, params, jpeg)
      close({ id: item!.id, version })
    } catch {
      setError('Your edits couldn’t be saved.')
      setSaving(false)
    }
  }
  const requestClose = (): void => (history.current.dirty ? setConfirmClose(true) : close())

  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return
      if (exporting || confirmClose) return
      const mod = e.metaKey || e.ctrlKey
      if (e.key === '\\') setBefore(true)
      else if (mod && e.key.toLowerCase() === 'z') e.shiftKey ? redo() : undo()
      else if (e.key.toLowerCase() === 'c' && !mod) {
        if (crop) applyCrop()
        else if (tab !== 'crop') openTab('crop')
        else startCrop()
      } else if (e.key === 'Enter' && crop) applyCrop()
      else if (e.key === 'Escape')
        picking
          ? setPicking(null)
          : crop
            ? setCrop(null)
            : tools.tool
              ? setTools({ ...tools, tool: null })
              : sticker !== null && tab === 'markup'
                ? setSticker(null)
                : requestClose()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    const up = (e: KeyboardEvent): void => {
      if (e.key === '\\') setBefore(false)
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
    }
  })

  const h = history.current
  return (
    <div className="editor" data-testid="editor">
      <div className="viewer-bar">
        <button className="ghost" onClick={requestClose}>
          Cancel
        </button>
        <span className="name">{name}</span>
        <div className="spacer" />
        <button className="ghost" disabled={!h.canUndo} onClick={undo} title="Undo (⌘Z)">
          Undo
        </button>
        <button className="ghost" disabled={!h.canRedo} onClick={redo} title="Redo (⇧⌘Z)">
          Redo
        </button>
        <button
          className="ghost"
          onPointerDown={() => setBefore(true)}
          onPointerUp={() => setBefore(false)}
          onPointerLeave={() => setBefore(false)}
          title="Hold to compare (\)"
        >
          Before
        </button>
        <button onClick={() => apply(DEFAULT_EDITS)}>Reset</button>
        <button onClick={() => setExporting(true)} disabled={!src} hidden={!item}>
          Export…
        </button>
        <button
          className="primary"
          onClick={save}
          disabled={saving || !src}
          data-testid="editor-done"
        >
          {saving ? 'Saving…' : 'Done'}
        </button>
      </div>
      <div className="editor-body">
        <div className="editor-stage" ref={stage}>
          {error ? (
            <div className="viewer-msg">{error}</div>
          ) : (
            <div
              className={`canvas-wrap ${shown.areas.some((a) => !a.hidden && a.replace && 'color' in a.replace && a.replace.color === 'transparent') ? 'see-through' : ''}`}
              style={{ width: cssW, height: cssH }}
            >
              <canvas
                key={canvasKey}
                ref={canvas}
                style={{ width: cssW, height: cssH }}
                data-testid="editor-canvas"
              />
              <canvas
                ref={marksCanvas}
                className="marks-canvas"
                style={{ width: cssW, height: cssH }}
              />
              {area && src && !crop && !before && (
                <AreaOverlay
                  area={area}
                  params={shown}
                  srcW={src.width}
                  srcH={src.height}
                  width={cssW}
                  height={cssH}
                  brush={areaBrush}
                  unit={(cssW / out.w) * Math.max(src.width, src.height)}
                  onChange={(a, key) =>
                    apply(
                      { ...params, areas: params.areas.map((x) => (x.id === a.id ? a : x)) },
                      key
                    )
                  }
                  onCommit={commit}
                />
              )}
              {tab === 'markup' && !tools.tool && src && !crop && !before && (
                <StickerOverlay
                  params={shown}
                  srcW={src.width}
                  srcH={src.height}
                  width={cssW}
                  height={cssH}
                  selected={sticker !== null && sticker < params.stickers.length ? sticker : null}
                  onSelect={setSticker}
                  onChange={apply}
                  onCommit={commit}
                />
              )}
              {tools.tool && src && !crop && !before && (
                <ToolOverlay
                  state={{ ...tools, tool: tools.tool }}
                  params={params}
                  source={src}
                  width={cssW}
                  height={cssH}
                  unit={(cssW / out.w) * Math.max(src.width, src.height)}
                  onChange={apply}
                  onCommit={commit}
                />
              )}
              {crop && !before && (
                <CropOverlay
                  rect={crop.rect}
                  aspect={cropAspect}
                  frameAspect={frameAspect}
                  onChange={(rect) => setCrop({ ...crop, rect })}
                />
              )}
              {picking === 'focus' && src && !before && (
                <div
                  className="pick-overlay"
                  data-testid="pick-overlay"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    const [x, y] = outputToSource(
                      src.width,
                      src.height,
                      shown,
                      (e.clientX - r.left) / cssW,
                      (e.clientY - r.top) / cssH
                    )
                    const focus = focusAt(x, y)
                    if (focus == null) return showNote('Still finding how far away things are…')
                    setPicking(null)
                    apply({
                      ...params,
                      lensBlur: { amount: params.lensBlur.amount || 50, focus }
                    })
                  }}
                />
              )}
              {before && <span className="before-tag">Before</span>}
              {(() => {
                // AI areas whose model is gone: drawn with their brush only, until it is downloaded again
                const a = params.areas.find((x) => aiState[x.id] === 'missing' && x.ai)
                if (!a?.ai) return null
                const m = models.find((x) => x.entry.id === a.ai!.model)
                return (
                  <div className="style-missing" role="status" data-testid="area-model-missing">
                    {`${a.name}: ${m?.entry.name ?? a.ai.model} isn’t downloaded`}
                    {m?.listed && (
                      <button
                        className="primary small"
                        onClick={() => void window.picx.addModel(m.entry.id)}
                        disabled={m.state.kind === 'downloading'}
                      >
                        Download
                      </button>
                    )}
                  </div>
                )
              })()}
              {aiStyle && styleMissing === styleKey && (
                <div className="style-missing" role="status">
                  {`${models.find((m) => m.entry.id === aiStyle.id)?.entry.name ?? 'This style'} isn’t downloaded`}
                  {models.some((m) => m.entry.id === aiStyle.id && m.listed) && (
                    <button
                      className="primary small"
                      onClick={() => void window.picx.addModel(aiStyle.id)}
                      disabled={models.some(
                        (m) => m.entry.id === aiStyle.id && m.state.kind === 'downloading'
                      )}
                    >
                      Download
                    </button>
                  )}
                </div>
              )}
              {note && (
                <div className="viewer-note" role="status">
                  {note}
                </div>
              )}
              {lost && (
                <button className="lost-overlay" onClick={() => setCanvasKey((k) => k + 1)}>
                  Preview paused — click to restore
                </button>
              )}
            </div>
          )}
        </div>
        <aside className="editor-panel">
          <Histogram
            canvas={canvas}
            version={`${JSON.stringify(shown)}${cssW}x${cssH}${src?.width}`}
          />
          <section>
            <div className="presets">
              <button onClick={auto} disabled={!src} title="Fix light and colour automatically">
                ✨ Auto
              </button>
              <button
                onClick={() => {
                  copyLook(lookOf(params))
                  showNote('Edits copied')
                }}
                title="Copy light, colour and detail, to paste on other photos"
              >
                Copy edits
              </button>
              <button
                onClick={() => {
                  const look = copiedLook()
                  if (look) apply(withLook(params, look))
                  else showNote('No edits copied yet')
                }}
              >
                Paste edits
              </button>
            </div>
          </section>
          <PanelTabs tab={tab} onTab={openTab} />
          {tab === 'adjust' && (
            <>
              <Section id="presets" title="Presets">
                <div className="presets">
                  {Object.keys(PRESETS).map((id) => (
                    <button
                      key={id}
                      className={params.preset === id ? 'on' : ''}
                      onClick={() => choosePreset(id)}
                    >
                      {PRESET_LABELS[id]}
                    </button>
                  ))}
                </div>
                <MyPresets
                  look={lookOf(params)}
                  onChoose={(look) => apply(withLook(params, look))}
                />
              </Section>
              <Section id="light" title="Light">
                {LIGHT.map(([k, label]) => (
                  <Slider
                    key={k}
                    name={k}
                    label={label}
                    value={params[k]}
                    onChange={(v) => setAdjust(k, v)}
                    onCommit={commit}
                  />
                ))}
              </Section>
              <Section id="colour" title="Colour">
                {COLOR.map(([k, label]) => (
                  <Slider
                    key={k}
                    name={k}
                    label={label}
                    value={params[k]}
                    onChange={(v) => setAdjust(k, v)}
                    onCommit={commit}
                  />
                ))}
              </Section>
              <Section id="detail" title="Detail">
                {DETAIL.map(([k, label]) => (
                  <Slider
                    key={k}
                    name={k}
                    label={label}
                    value={params[k]}
                    onChange={(v) => setAdjust(k, v)}
                    onCommit={commit}
                  />
                ))}
                {depthModel &&
                  (depthModel.state.kind === 'ready' ? (
                    <Slider
                      name="haze"
                      label={making.depth && params.haze ? 'Haze (finding distances…)' : 'Haze'}
                      value={params.haze}
                      onChange={(v) => setAdjust('haze', v)}
                      onCommit={commit}
                    />
                  ) : (
                    <DownloadRow
                      model={depthModel}
                      what="Clear haze, or add mist, in the distance"
                      testId="haze-download"
                    />
                  ))}
                {faceModel &&
                  (faceModel.state.kind === 'ready' ? (
                    <Slider
                      name="restore"
                      label={making.restore ? 'Restore faces (finding faces…)' : 'Restore faces'}
                      value={params.restore}
                      onChange={(v) => setAdjust('restore', v)}
                      onCommit={commit}
                    />
                  ) : (
                    <DownloadRow
                      model={faceModel}
                      what="Restore faces in old, blurry or small photos"
                      testId="restore-download"
                    />
                  ))}
                {sharpModel &&
                  (sharpModel.state.kind === 'ready' ? (
                    <Slider
                      name="deblur"
                      label={making.deblur ? 'Fix shake (about a minute…)' : 'Fix shake'}
                      value={params.deblur}
                      onChange={(v) => setAdjust('deblur', v)}
                      onCommit={commit}
                    />
                  ) : (
                    <DownloadRow
                      model={sharpModel}
                      what="Fix a photo blurred by a shaking camera"
                      testId="deblur-download"
                    />
                  ))}
              </Section>
              {depthModel && (
                <Section id="lens" title="Lens blur" open={false}>
                  {depthModel.state.kind === 'ready' ? (
                    <>
                      <RangeSlider
                        label={
                          making.depth && params.lensBlur.amount
                            ? 'Blur (finding distances…)'
                            : 'Blur'
                        }
                        min={0}
                        max={100}
                        value={params.lensBlur.amount}
                        testId="lens-amount"
                        onChange={(v) => {
                          // the first time: focus on what is in the middle of the photo
                          const first = params.lensBlur.amount === 0 && params.lensBlur.focus === 0
                          const middle = first ? focusAt(0.5, 0.5) : null
                          apply(
                            {
                              ...params,
                              lensBlur: { amount: v, focus: middle ?? params.lensBlur.focus }
                            },
                            'lens-amount'
                          )
                        }}
                        onCommit={commit}
                      />
                      <RangeSlider
                        label="Focus: near … far"
                        min={0}
                        max={100}
                        value={Math.round(params.lensBlur.focus * 100)}
                        testId="lens-focus"
                        onChange={(v) =>
                          apply(
                            { ...params, lensBlur: { ...params.lensBlur, focus: v / 100 } },
                            'lens-focus'
                          )
                        }
                        onCommit={commit}
                      />
                      <div className="presets">
                        <button
                          className={picking === 'focus' ? 'on' : ''}
                          data-testid="pick-focus"
                          onClick={() => setPicking(picking === 'focus' ? null : 'focus')}
                          title="Click the photo where it should be sharp"
                        >
                          {picking === 'focus' ? 'Click the photo…' : 'Pick focus'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <DownloadRow
                      model={depthModel}
                      what="Blur by distance, like a camera lens"
                      testId="lens-download"
                    />
                  )}
                </Section>
              )}
              <Section id="curves" title="Curves" open={false}>
                <CurvesEditor
                  curves={params.curves}
                  onChange={(c, key) => apply({ ...params, curves: c, preset: null }, key)}
                  onCommit={commit}
                />
              </Section>
              <Section id="hue" title="Colour by hue" open={false}>
                <HueMixer
                  hsl={params.hsl}
                  onChange={(h, key) => apply({ ...params, hsl: h, preset: null }, key)}
                  onCommit={commit}
                />
              </Section>
              <Section id="effects" title="Effects" open={false}>
                {colorModel &&
                  (colorModel.state.kind === 'ready' ? (
                    <Slider
                      name="colorize"
                      label="Colourise"
                      value={params.colorize}
                      onChange={(v) => apply({ ...params, colorize: v, preset: null }, 'colorize')}
                      onCommit={commit}
                    />
                  ) : (
                    <div className="slider-row-note">
                      <span className="muted">Colourise a black-and-white photo</span>
                      <button
                        className="ghost small ai-parts"
                        data-testid="colorize-download"
                        disabled={colorModel.state.kind === 'downloading'}
                        title={`Needs ${colorModel.entry.name} (${sizeText(colorModel.entry.bytes)}, ${colorModel.entry.licence})`}
                        onClick={() => void window.picx.addModel(colorModel.entry.id)}
                      >
                        Download
                        <span className="badge">
                          {colorModel.state.kind === 'downloading'
                            ? `${Math.round(colorModel.state.fraction * 100)} %`
                            : `↓ ${sizeText(colorModel.entry.bytes)}`}
                        </span>
                      </button>
                    </div>
                  ))}
                <RangeSlider
                  label="Grain"
                  min={0}
                  max={100}
                  value={params.grain.amount}
                  testId="grain-amount"
                  onChange={(v) =>
                    apply(
                      { ...params, grain: { ...params.grain, amount: v }, preset: null },
                      'grain-amount'
                    )
                  }
                  onCommit={commit}
                />
                <RangeSlider
                  label="Grain size"
                  min={0}
                  max={100}
                  value={params.grain.size}
                  testId="grain-size"
                  onChange={(v) =>
                    apply(
                      { ...params, grain: { ...params.grain, size: v }, preset: null },
                      'grain-size'
                    )
                  }
                  onCommit={commit}
                />
                <RangeSlider
                  label="Border"
                  min={0}
                  max={20}
                  value={params.border.width}
                  testId="border-width"
                  onChange={(v) =>
                    apply({ ...params, border: { ...params.border, width: v } }, 'border-width')
                  }
                  onCommit={commit}
                />
                <div className="swatches border-colours">
                  {[
                    ['#ffffff', 'White border'],
                    ['#000000', 'Black border'],
                    ['#f3ede2', 'Cream border'],
                    ['#7d7d7d', 'Grey border']
                  ].map(([c, label]) => (
                    <button
                      key={c}
                      aria-label={label}
                      title={label}
                      className={params.border.color === c ? 'on' : ''}
                      style={{ background: c }}
                      onClick={() =>
                        apply({ ...params, border: { width: params.border.width || 4, color: c } })
                      }
                    />
                  ))}
                  <input
                    type="color"
                    aria-label="Border colour"
                    value={params.border.color}
                    onChange={(e) =>
                      apply(
                        {
                          ...params,
                          border: { width: params.border.width || 4, color: e.target.value }
                        },
                        'border-colour'
                      )
                    }
                    onBlur={commit}
                  />
                </div>
              </Section>
            </>
          )}
          {tab === 'areas' && (
            <AreasPanel
              params={params}
              selected={areaId}
              onSelect={setAreaId}
              brush={areaBrush}
              onBrush={setAreaBrush}
              showOverlay={showArea}
              onShowOverlay={setShowArea}
              onChange={apply}
              onCommit={commit}
              models={models}
              aiState={aiState}
              picks={picks}
            />
          )}
          {tab === 'styles' && (
            <StylesPanel
              params={params}
              source={src}
              target={styleTo}
              models={models}
              onChange={apply}
              onCommit={commit}
              onMore={() => {
                if (history.current.dirty)
                  showNote(
                    'Save or cancel your edits first; more styles are in Settings › AI models'
                  )
                else {
                  close()
                  useApp.getState().setView('settings')
                }
              }}
            />
          )}
          {tab === 'crop' && (
            <section>
              <div className="geo-row">
                <button
                  className={crop ? 'on' : ''}
                  onClick={() => (crop ? applyCrop() : startCrop())}
                  title="Crop (C)"
                >
                  {crop ? 'Apply crop' : 'Crop'}
                </button>
                <button onClick={() => rotate(-1)} title="Rotate left">
                  ⟲ Left
                </button>
                <button onClick={() => rotate(1)} title="Rotate right">
                  ⟳ Right
                </button>
                <button
                  className={params.flipH ? 'on' : ''}
                  onClick={() => flip('H')}
                  title="Flip horizontal"
                >
                  Flip ↔
                </button>
                <button
                  className={params.flipV ? 'on' : ''}
                  onClick={() => flip('V')}
                  title="Flip vertical"
                >
                  Flip ↕
                </button>
              </div>
              {crop && (
                <div className="presets">
                  {ASPECTS.map((a) => (
                    <button
                      key={a.label}
                      className={crop.aspect === a.value ? 'on' : ''}
                      onClick={() => {
                        const ar = a.value === 'original' ? frameAspect : a.value
                        setCrop({
                          rect: ar ? fitAspect(crop.rect, ar, frameAspect) : crop.rect,
                          aspect: a.value
                        })
                      }}
                    >
                      {a.label}
                    </button>
                  ))}
                  <button
                    onClick={() => setCrop({ rect: { x: 0, y: 0, w: 1, h: 1 }, aspect: null })}
                  >
                    Reset crop
                  </button>
                </div>
              )}
              <Slider
                name="straighten"
                label="Straighten"
                value={params.straighten}
                step={0.1}
                onChange={(v) => apply({ ...params, straighten: v }, 'straighten')}
                onCommit={commit}
              />
              <Slider
                name="perspV"
                label="Lean forward / back"
                value={params.perspV}
                onChange={(v) => apply({ ...params, perspV: v }, 'perspV')}
                onCommit={commit}
              />
              <Slider
                name="perspH"
                label="Turn left / right"
                value={params.perspH}
                onChange={(v) => apply({ ...params, perspH: v }, 'perspH')}
                onCommit={commit}
              />
            </section>
          )}
          {(tab === 'retouch' || tab === 'markup') && (
            <ToolPanel
              part={tab}
              state={tools}
              params={params}
              onState={(s) => {
                if (s.tool) setCrop(null)
                setTools(s)
              }}
              onChange={(p) => apply(p)}
              onAddSticker={addSticker}
              onFaceFun={faceFun}
              finding={finding}
              eraseModel={
                models.find(
                  (m) =>
                    m.listed && m.supported && m.entry.use === 'erase' && m.state.kind === 'ready'
                ) ??
                models.find((m) => m.listed && m.supported && m.entry.use === 'erase') ??
                null
              }
              erasing={erasing}
            />
          )}
        </aside>
      </div>
      {confirmClose && (
        <Confirm
          title="Discard your changes?"
          confirmLabel="Discard"
          danger
          onCancel={() => setConfirmClose(false)}
          onConfirm={() => close()}
        >
          <p>Your edits to this photo since you opened it will be lost.</p>
        </Confirm>
      )}
      {exporting && src && item && (
        <ExportDialog
          items={[item]}
          params={params}
          aspect={
            src
              ? outputSize(src.width, src.height, params).w /
                outputSize(src.width, src.height, params).h
              : 1
          }
          onClose={() => setExporting(false)}
        />
      )}
    </div>
  )
}
