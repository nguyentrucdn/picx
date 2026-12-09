import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  DEFAULT_EDITS, PRESETS, PRESET_LABELS, lookOf, normalizeEdits, outputSize, sameLook, turnEdits, withLook, type Adjustment, type CropRect, type EditParams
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
import { drawMarks, withMarks } from './marks'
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
    const blob = await withMarks(canvas, p, source.width, source.height).convertToBlob({ type: 'image/jpeg', quality })
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    r.dispose()
  }
}

/** Edit a library photo, or a picture of the Clipboard page (whose edits stay with it, out of the library). */
export function Editor(props: { item: MediaItem } | { clip: ClipItem }): React.JSX.Element {
  const clip = 'clip' in props ? props.clip : null
  const item = 'item' in props ? props.item : null
  const key = clip ? clip.id : item!.id
  const name = clip ? 'Clipboard picture' : item!.name
  const closeLibrary = useApp((s) => s.closeEditor)
  const close = (saved?: { id: number; version: number }): void => (clip ? useApp.setState({ editingClip: null }) : closeLibrary(saved))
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
  const [tools, setTools] = useState<ToolState>({ tool: null, size: 0.02, color: '#ff3b30' })
  const marksCanvas = useRef<HTMLCanvasElement>(null)
  const [saving, setSaving] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [note, showNote] = useNote()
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
        const saved = clip ? (clip.edits ? { params: clip.edits, derivativesReady: true } : null) : await window.picx.getEdits(item!.id)
        const initial = saved ? normalizeEdits(saved.params) : DEFAULT_EDITS
        history.current = new EditHistory(initial)
        if (!alive) return
        setParams(initial)
        const preview = await loadBitmap(clip ? `picx://clip/${clip.id}?original=1&open=${openedAt}` : `picx://preview/${item!.id}?edited=0&open=${openedAt}`, PREVIEW_MAX)
        if (!alive) return
        source.current = preview
        renderer.current?.setSource(preview, preview.width, preview.height)
        setReady(true)
        if (clip) return // the picture itself: nothing sharper to come
        if (saved && !saved.derivativesReady) {
          // The file changed on disk (or the cache was cleared): rebuild the edited thumb/preview.
          const jpeg = await renderToJpeg(preview, initial, SAVE_PREVIEW_MAX)
          if (!alive) return
          const version = await window.picx.saveEdits(item!.id, initial, jpeg)
          useApp.setState({ lastEdit: { id: item!.id, version } })
        }
        const full = await loadBitmap(`picx://fullres/${item!.id}?open=${openedAt}`, Math.min(PREVIEW_MAX, renderer.current?.maxTextureSize || PREVIEW_MAX))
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
    const [w, h] = [Math.round(cssW * dpr), Math.round(cssH * dpr)]
    r.render(shown, w, h)
    const m = marksCanvas.current
    const ctx = m?.getContext('2d')
    if (m && ctx && canvas.current) {
      m.width = w // also clears it
      m.height = h
      drawMarks(ctx, canvas.current, shown, src.width, src.height, w, h)
    }
  })

  const setAdjust = (k: Adjustment, v: number): void => apply({ ...params, [k]: v, preset: null }, k)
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
    apply({ ...params, rotate90: ((params.rotate90 + d + 4) % 4) as 0 | 1 | 2 | 3, crop: null, perspH, perspV })
  }
  const flip = (axis: 'H' | 'V'): void => {
    const c = params.crop
    const mirrored = c && (axis === 'H' ? { ...c, x: 1 - c.x - c.w } : { ...c, y: 1 - c.y - c.h })
    const persp = axis === 'H' ? { perspH: params.perspH ? -params.perspH : 0 } : { perspV: params.perspV ? -params.perspV : 0 }
    apply({ ...params, [`flip${axis}`]: !params[`flip${axis}`], crop: mirrored, ...persp })
  }
  const frameAspect = src ? outputSize(src.width, src.height, { ...params, crop: null }).w / outputSize(src.width, src.height, { ...params, crop: null }).h : 1
  const cropAspect = crop?.aspect === 'original' ? frameAspect : (crop?.aspect ?? null)
  const startCrop = (): void => {
    setTools({ ...tools, tool: null })
    setCrop({ rect: params.crop ?? { x: 0, y: 0, w: 1, h: 1 }, aspect: null })
  }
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
      if (clip) {
        // the whole picture, with its edits; none left: back to as copied
        const none = JSON.stringify(normalizeEdits(params)) === JSON.stringify(DEFAULT_EDITS)
        const png = none ? null : (await renderFullRes(`picx://clip/${clip.id}?original=1`, params, null)).bytes
        await window.picx.clipSaveEdits(clip.id, none ? null : params, png)
        return close()
      }
      const jpeg = await renderToJpeg(source.current, params, SAVE_PREVIEW_MAX)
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
      else if (e.key.toLowerCase() === 'c' && !mod) crop ? applyCrop() : startCrop()
      else if (e.key === 'Enter' && crop) applyCrop()
      else if (e.key === 'Escape') crop ? setCrop(null) : tools.tool ? setTools({ ...tools, tool: null }) : requestClose()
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
              <canvas ref={marksCanvas} className="marks-canvas" style={{ width: cssW, height: cssH }} />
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
              {before && <span className="before-tag">Before</span>}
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
          <Histogram canvas={canvas} version={`${JSON.stringify(shown)}${cssW}x${cssH}${src?.width}`} />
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
          <section>
            <h4>Presets</h4>
            <div className="presets">
              {Object.keys(PRESETS).map((id) => (
                <button key={id} className={params.preset === id ? 'on' : ''} onClick={() => choosePreset(id)}>
                  {PRESET_LABELS[id]}
                </button>
              ))}
            </div>
            <MyPresets look={lookOf(params)} onChoose={(look) => apply(withLook(params, look))} />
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
            <h4>Detail</h4>
            {DETAIL.map(([k, label]) => (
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
            <Slider name="perspV" label="Lean forward / back" value={params.perspV} onChange={(v) => apply({ ...params, perspV: v }, 'perspV')} onCommit={commit} />
            <Slider name="perspH" label="Turn left / right" value={params.perspH} onChange={(v) => apply({ ...params, perspH: v }, 'perspH')} onCommit={commit} />
          </section>
          <ToolPanel
            state={tools}
            params={params}
            onState={(s) => {
              if (s.tool) setCrop(null)
              setTools(s)
            }}
            onChange={(p) => apply(p)}
          />
        </aside>
      </div>
      {confirmClose && (
        <Confirm title="Discard your changes?" confirmLabel="Discard" danger onCancel={() => setConfirmClose(false)} onConfirm={() => close()}>
          <p>Your edits to this photo since you opened it will be lost.</p>
        </Confirm>
      )}
      {exporting && src && item && <ExportDialog item={item} params={params} onClose={() => setExporting(false)} />}
    </div>
  )
}
