import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  DEFAULT_EDITS, PRESETS, PRESET_LABELS, normalizeEdits, outputSize, type Adjustment, type CropRect, type EditParams
} from '@shared/edits'
import type { MediaItem } from '@shared/types'
import { Confirm } from '../components/Confirm'
import { useApp } from '../store'
import { CropOverlay } from './CropOverlay'
import { fitAspect } from './cropMath'
import { ExportDialog } from './ExportDialog'
import { EditHistory } from './history'
import { EditRenderer } from './renderer'
import { Slider } from './Slider'

const PREVIEW_MAX = 4096
const SAVE_PREVIEW_MAX = 2048
const ASPECTS: { label: string; value: number | 'original' | null }[] = [
  { label: 'Free', value: null },
  { label: 'Original', value: 'original' },
  { label: '1:1', value: 1 },
  { label: '4:3', value: 4 / 3 },
  { label: '16:9', value: 16 / 9 }
]
const LIGHT: [Adjustment, string][] = [
  ['exposure', 'Exposure'],
  ['contrast', 'Contrast'],
  ['highlights', 'Highlights'],
  ['shadows', 'Shadows']
]
const COLOR: [Adjustment, string][] = [
  ['temperature', 'Temperature'],
  ['tint', 'Tint'],
  ['vibrance', 'Vibrance'],
  ['saturation', 'Saturation']
]
const ADJUSTMENTS: Adjustment[] = ['exposure', 'contrast', 'highlights', 'shadows', 'temperature', 'tint', 'vibrance', 'saturation']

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

export async function renderToJpeg(source: ImageBitmap, p: EditParams, maxSide: number, quality = 0.9): Promise<Uint8Array> {
  const out = outputSize(source.width, source.height, p)
  const s = Math.min(1, maxSide / Math.max(out.w, out.h))
  const canvas = new OffscreenCanvas(1, 1)
  const r = new EditRenderer(canvas)
  try {
    r.setSource(source, source.width, source.height)
    const w = Math.max(1, Math.round(out.w * s))
    const h = Math.max(1, Math.round(out.h * s))
    r.render(p, w, h)
    r.verifyOutput(w, h)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    r.dispose()
  }
}

export function Editor(props: { item: MediaItem }): React.JSX.Element {
  const { item } = props
  const close = useApp((s) => s.closeEditor)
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
  const [crop, setCrop] = useState<{ rect: CropRect; aspect: number | 'original' | null } | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [box, setBox] = useState({ w: 800, h: 600 })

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
        const saved = await window.picx.getEdits(item.id)
        const initial = saved ? normalizeEdits(saved.params) : DEFAULT_EDITS
        history.current = new EditHistory(initial)
        if (!alive) return
        setParams(initial)
        const preview = await loadBitmap(`picx://preview/${item.id}?edited=0&open=${openedAt}`, PREVIEW_MAX)
        if (!alive) return
        source.current = preview
        renderer.current?.setSource(preview, preview.width, preview.height)
        setReady(true)
        if (saved && !saved.derivativesReady) {
          // The file changed on disk (or the cache was cleared): rebuild the edited thumb/preview.
          const jpeg = await renderToJpeg(preview, initial, SAVE_PREVIEW_MAX)
          if (!alive) return
          const version = await window.picx.saveEdits(item.id, initial, jpeg)
          useApp.setState({ lastEdit: { id: item.id, version } })
        }
        const full = await loadBitmap(`picx://fullres/${item.id}?open=${openedAt}`, Math.min(PREVIEW_MAX, renderer.current?.maxTextureSize || PREVIEW_MAX))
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
  }, [item.id])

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
      renderer.current = r
      setLost(false)
      bump((n) => n + 1)
      return () => r.dispose()
    } catch {
      setError('This computer’s graphics can’t run the editor.')
      return undefined
    }
  }, [canvasKey])

  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setBox({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  const shown: EditParams = before ? DEFAULT_EDITS : crop ? { ...params, crop: null } : params
  const src = source.current
  const out = src ? outputSize(src.width, src.height, shown) : { w: 1, h: 1 }
  const fit = Math.min((box.w - 40) / out.w, (box.h - 40) / out.h, 1)
  const cssW = Math.max(1, Math.floor(out.w * fit))
  const cssH = Math.max(1, Math.floor(out.h * fit))

  useEffect(() => {
    const r = renderer.current
    if (!r || !src || lost) return
    const dpr = window.devicePixelRatio || 1
    r.render(shown, Math.round(cssW * dpr), Math.round(cssH * dpr))
  })

  const setAdjust = (k: Adjustment, v: number): void => apply({ ...params, [k]: v, preset: null }, k)
  const choosePreset = (id: string): void => {
    const cleared = Object.fromEntries(ADJUSTMENTS.map((k) => [k, 0]))
    apply({ ...params, ...cleared, ...PRESETS[id], preset: id })
  }
  const rotate = (d: 1 | -1): void => apply({ ...params, rotate90: ((params.rotate90 + d + 4) % 4) as 0 | 1 | 2 | 3, crop: null })
  const flip = (axis: 'H' | 'V'): void => {
    const c = params.crop
    const mirrored = c && (axis === 'H' ? { ...c, x: 1 - c.x - c.w } : { ...c, y: 1 - c.y - c.h })
    apply({ ...params, [`flip${axis}`]: !params[`flip${axis}`], crop: mirrored })
  }
  const frameAspect = src ? outputSize(src.width, src.height, { ...params, crop: null }).w / outputSize(src.width, src.height, { ...params, crop: null }).h : 1
  const cropAspect = crop?.aspect === 'original' ? frameAspect : (crop?.aspect ?? null)
  const startCrop = (): void => setCrop({ rect: params.crop ?? { x: 0, y: 0, w: 1, h: 1 }, aspect: null })
  const applyCrop = (): void => {
    if (!crop) return
    const r = crop.rect
    apply({ ...params, crop: r.x <= 0.001 && r.y <= 0.001 && r.w >= 0.999 && r.h >= 0.999 ? null : r })
    setCrop(null)
  }

  const save = async (): Promise<void> => {
    if (!history.current.dirty) return close()
    if (!source.current) return
    setSaving(true)
    try {
      const jpeg = await renderToJpeg(source.current, params, SAVE_PREVIEW_MAX)
      const version = await window.picx.saveEdits(item.id, params, jpeg)
      close({ id: item.id, version })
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
      else if (e.key.toLowerCase() === 'c' && !mod) crop ? applyCrop() : startCrop()
      else if (e.key === 'Enter' && crop) applyCrop()
      else if (e.key === 'Escape') crop ? setCrop(null) : requestClose()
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
        <span className="name">{item.name}</span>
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
        <button onClick={() => setExporting(true)} disabled={!src}>
          Export…
        </button>
        <button className="primary" onClick={save} disabled={saving || !src} data-testid="editor-done">
          {saving ? 'Saving…' : 'Done'}
        </button>
      </div>
      <div className="editor-body">
        <div className="editor-stage" ref={stage}>
          {error ? (
            <div className="viewer-msg">{error}</div>
          ) : (
            <div className="canvas-wrap" style={{ width: cssW, height: cssH }}>
              <canvas key={canvasKey} ref={canvas} style={{ width: cssW, height: cssH }} data-testid="editor-canvas" />
              {crop && !before && (
                <CropOverlay
                  rect={crop.rect}
                  aspect={cropAspect}
                  frameAspect={frameAspect}
                  onChange={(rect) => setCrop({ ...crop, rect })}
                />
              )}
              {before && <span className="before-tag">Before</span>}
              {lost && (
                <button className="lost-overlay" onClick={() => setCanvasKey((k) => k + 1)}>
                  Preview paused — click to restore
                </button>
              )}
            </div>
          )}
        </div>
        <aside className="editor-panel">
          <section>
            <h4>Presets</h4>
            <div className="presets">
              {Object.keys(PRESETS).map((id) => (
                <button key={id} className={params.preset === id ? 'on' : ''} onClick={() => choosePreset(id)}>
                  {PRESET_LABELS[id]}
                </button>
              ))}
            </div>
          </section>
          <section>
            <h4>Light</h4>
            {LIGHT.map(([k, label]) => (
              <Slider key={k} name={k} label={label} value={params[k]} onChange={(v) => setAdjust(k, v)} onCommit={commit} />
            ))}
          </section>
          <section>
            <h4>Colour</h4>
            {COLOR.map(([k, label]) => (
              <Slider key={k} name={k} label={label} value={params[k]} onChange={(v) => setAdjust(k, v)} onCommit={commit} />
            ))}
          </section>
          <section>
            <h4>Geometry</h4>
            <div className="geo-row">
              <button className={crop ? 'on' : ''} onClick={() => (crop ? applyCrop() : startCrop())} title="Crop (C)">
                {crop ? 'Apply crop' : 'Crop'}
              </button>
              <button onClick={() => rotate(-1)} title="Rotate left">
                ⟲ Left
              </button>
              <button onClick={() => rotate(1)} title="Rotate right">
                ⟳ Right
              </button>
              <button className={params.flipH ? 'on' : ''} onClick={() => flip('H')} title="Flip horizontal">
                Flip ↔
              </button>
              <button className={params.flipV ? 'on' : ''} onClick={() => flip('V')} title="Flip vertical">
                Flip ↕
              </button>
            </div>
            {crop && (
              <div className="presets">
                {ASPECTS.map((a) => (
                  <button key={a.label} className={crop.aspect === a.value ? 'on' : ''} onClick={() => {
                      const ar = a.value === 'original' ? frameAspect : a.value
                      setCrop({ rect: ar ? fitAspect(crop.rect, ar, frameAspect) : crop.rect, aspect: a.value })
                    }}>
                    {a.label}
                  </button>
                ))}
                <button onClick={() => setCrop({ rect: { x: 0, y: 0, w: 1, h: 1 }, aspect: null })}>Reset crop</button>
              </div>
            )}
            <Slider name="straighten" label="Straighten" value={params.straighten} step={0.1} onChange={(v) => apply({ ...params, straighten: v }, 'straighten')} onCommit={commit} />
          </section>
        </aside>
      </div>
      {confirmClose && (
        <Confirm title="Discard your changes?" confirmLabel="Discard" danger onCancel={() => setConfirmClose(false)} onConfirm={() => close()}>
          <p>Your edits to this photo since you opened it will be lost.</p>
        </Confirm>
      )}
      {exporting && src && <ExportDialog item={item} params={params} onClose={() => setExporting(false)} />}
    </div>
  )
}
