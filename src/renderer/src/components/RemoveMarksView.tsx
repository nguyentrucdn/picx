import { useEffect, useMemo, useRef, useState } from 'react'
import { anchorBox, grow, nearEdge, placeBox, type Anchor, type Box } from '@shared/eraseAreas'
import type { ModelInfo } from '@shared/models'
import type { MediaItem } from '@shared/types'
import { DownloadRow } from '../editor/ModelGate'
import { useStyleModels } from '../editor/useStyleModels'

interface Area {
  key: string
  box: Box
}
const pct = (b: Box): React.CSSProperties => ({
  left: `${b.x * 100}%`,
  top: `${b.y * 100}%`,
  width: `${b.w * 100}%`,
  height: `${b.h * 100}%`
})
const s = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
const ready = (m: ModelInfo | null): boolean => m?.state.kind === 'ready'
const modelOf = (models: ModelInfo[], use: string): ModelInfo | null => {
  const fit = models.filter((m) => m.listed && m.supported && m.entry.use === use)
  return fit.find((m) => m.state.kind === 'ready') ?? fit[0] ?? null
}

/**
 * Remove text and logos: find the areas (text the reader finds, or one box in the same corner of every photo), review
 * them (click an area or a photo to leave it), then erase. Nothing changes until Erase.
 */
export function RemoveMarksView(props: {
  items: MediaItem[]
  onCancel(): void
  /** Each photo's ticked areas, with its size (px, upright). */
  onErase(areas: Map<number, { boxes: Box[]; w: number; h: number }>): void
}): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const models = useStyleModels()
  const textModel = modelOf(models, 'text')
  const eraseModel = modelOf(models, 'erase')
  const [tab, setTab] = useState<'text' | 'spot'>('text')
  const [edges, setEdges] = useState(false)
  /** Text boxes per photo (null: not read yet). */
  const [found, setFound] = useState<Map<number, Box[] | null>>(new Map())
  const [reading, setReading] = useState(false)
  const [spot, setSpot] = useState<{ anchor: Anchor; w: number; h: number } | null>(null)
  const [off, setOff] = useState<Set<string>>(new Set())
  const [skipPhoto, setSkipPhoto] = useState<Set<number>>(new Set())
  const [sizes, setSizes] = useState<Map<number, { w: number; h: number }>>(new Map())
  const [shown, setShown] = useState(props.items[0]?.id ?? 0)
  const [drag, setDrag] = useState<Box | null>(null)

  useEffect(() => ref.current?.showModal(), [])

  // Read the text boxes once the text model is there, one photo at a time.
  const textReady = ready(textModel)
  useEffect(() => {
    if (!textReady) return
    let alive = true
    void (async () => {
      setReading(true)
      for (const m of props.items) {
        const boxes = await window.picx.readTextBoxes(m.id).catch(() => null)
        if (!alive) return
        setFound((f) => new Map(f).set(m.id, boxes))
      }
      if (alive) setReading(false)
    })()
    return () => {
      alive = false
    }
  }, [textReady, props.items])

  const areas = useMemo(() => {
    const out = new Map<number, Area[]>()
    for (const m of props.items) {
      const size = sizes.get(m.id)
      const list: Area[] = []
      if (size) {
        for (const [i, b] of (found.get(m.id) ?? []).entries()) {
          if (!edges || nearEdge(b))
            list.push({ key: `${m.id}:t${i}`, box: grow(b, size.w, size.h) })
        }
        if (spot)
          list.push({
            key: `${m.id}:s`,
            box: placeBox(spot.anchor, size.w, size.h, spot.w, spot.h)
          })
      }
      out.set(m.id, list)
    }
    return out
  }, [props.items, sizes, found, edges, spot])

  const ticked = (id: number): Box[] =>
    skipPhoto.has(id) ? [] : (areas.get(id) ?? []).filter((a) => !off.has(a.key)).map((a) => a.box)
  const counts = props.items.map((m) => ticked(m.id).length)
  const total = counts.reduce((a, b) => a + b, 0)
  const photos = counts.filter((n) => n > 0).length
  const toggle = (key: string): void =>
    setOff((o) => {
      const n = new Set(o)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })

  const sized = (id: number, img: HTMLImageElement): void => {
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (w && h && !sizes.has(id)) setSizes((m) => new Map(m).set(id, { w, h }))
  }
  const overlay = (id: number, large: boolean): React.JSX.Element => (
    <>
      {(areas.get(id) ?? []).map((a) => (
        <button
          key={a.key}
          type="button"
          data-testid="mark-area"
          className={`mark-area ${off.has(a.key) || skipPhoto.has(id) ? 'off' : ''}`}
          style={{ ...pct(a.box), pointerEvents: large && tab === 'spot' ? 'none' : undefined }}
          title={
            off.has(a.key)
              ? 'Left as it is: click to erase it'
              : 'Will be erased: click to leave it'
          }
          onClick={(e) => {
            e.stopPropagation()
            toggle(a.key)
          }}
        />
      ))}
    </>
  )

  const shownItem = props.items.find((m) => m.id === shown) ?? props.items[0]
  const at = (e: React.PointerEvent, el: HTMLElement): [number, number] => {
    const r = el.getBoundingClientRect()
    return [
      Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    ]
  }
  const start = useRef<[number, number] | null>(null)

  return (
    <dialog ref={ref} className="remove-marks" data-testid="remove-marks" onCancel={props.onCancel}>
      <header className="marks-head">
        <h3>Remove text and logos</h3>
        <div role="tablist" className="tabs">
          <button role="tab" aria-selected={tab === 'text'} onClick={() => setTab('text')}>
            Find text
          </button>
          <button role="tab" aria-selected={tab === 'spot'} onClick={() => setTab('spot')}>
            Same spot
          </button>
        </div>
        <span data-testid="marks-count">
          {s(total, 'area', 'areas')} on {s(photos, 'photo', 'photos')} will be erased
        </span>
      </header>
      <div className="marks-tools">
        {tab === 'text' ? (
          textModel && !textReady ? (
            <DownloadRow
              model={textModel}
              what="Finding text needs the text reader"
              testId="marks-download-text"
            />
          ) : !textModel ? (
            <span className="muted">
              Finding text isn’t available on this computer; use Same spot.
            </span>
          ) : (
            <>
              <label className="setting">
                <input
                  type="checkbox"
                  checked={edges}
                  onChange={(e) => setEdges(e.target.checked)}
                />
                <span>Only near the edges</span>
              </label>
              {reading && <span className="muted">Reading the photos…</span>}
            </>
          )
        ) : (
          <span className="muted">
            {spot
              ? 'Drag again to move the box.'
              : 'Drag a box over the mark on the photo below; it goes in the same corner of every photo.'}
          </span>
        )}
      </div>
      <div className="marks-body">
        {shownItem && (
          <div className="marks-large">
            <div
              className={`marks-frame ${tab === 'spot' ? 'drawing' : ''}`}
              data-testid="marks-large"
              onPointerDown={(e) => {
                if (tab !== 'spot') return
                ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
                start.current = at(e, e.currentTarget)
              }}
              onPointerMove={(e) => {
                if (!start.current) return
                const [x, y] = at(e, e.currentTarget)
                const [x0, y0] = start.current
                setDrag({
                  x: Math.min(x, x0),
                  y: Math.min(y, y0),
                  w: Math.abs(x - x0),
                  h: Math.abs(y - y0)
                })
              }}
              onPointerUp={() => {
                const size = sizes.get(shownItem.id)
                if (drag && size && drag.w > 0.005 && drag.h > 0.005)
                  setSpot({ anchor: anchorBox(drag), w: size.w, h: size.h })
                start.current = null
                setDrag(null)
              }}
            >
              <img
                src={`picx://preview/${shownItem.id}?edited=0`}
                alt=""
                draggable={false}
                onLoad={(e) => sized(shownItem.id, e.currentTarget)}
              />
              {overlay(shownItem.id, true)}
              {drag && <div className="mark-area drawing" style={pct(drag)} />}
            </div>
          </div>
        )}
        <div className="marks-grid">
          {props.items.map((m) => {
            const list = areas.get(m.id) ?? []
            // null: the reader couldn't read it, which is not the same as finding no text
            const unread = found.has(m.id) && found.get(m.id) === null && !list.length
            const nothing = sizes.has(m.id) && found.has(m.id) && !unread && !list.length
            return (
              <div
                key={m.id}
                className={`marks-photo ${m.id === shown ? 'shown' : ''}`}
                data-testid="marks-photo"
              >
                <div className="marks-thumb" onClick={() => setShown(m.id)}>
                  <img
                    src={`picx://preview/${m.id}?edited=0`}
                    alt={m.name}
                    draggable={false}
                    onLoad={(e) => sized(m.id, e.currentTarget)}
                  />
                  {overlay(m.id, false)}
                </div>
                {unread ? (
                  <span className="muted small-note">Couldn’t read this photo</span>
                ) : nothing ? (
                  <span className="muted small-note">Nothing found</span>
                ) : (
                  <label className="small-note">
                    <input
                      type="checkbox"
                      checked={!skipPhoto.has(m.id)}
                      onChange={(e) =>
                        setSkipPhoto((sp) => {
                          const n = new Set(sp)
                          if (e.target.checked) n.delete(m.id)
                          else n.add(m.id)
                          return n
                        })
                      }
                    />{' '}
                    Erase on this photo
                  </label>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <footer className="actions">
        {eraseModel && !ready(eraseModel) && (
          <DownloadRow
            model={eraseModel}
            what="Erasing needs the erase model"
            testId="marks-download-erase"
          />
        )}
        <button onClick={props.onCancel}>Cancel</button>
        <button
          className="primary"
          disabled={!total || !ready(eraseModel)}
          onClick={() => {
            const out = new Map<number, { boxes: Box[]; w: number; h: number }>()
            for (const m of props.items) {
              const boxes = ticked(m.id)
              const size = sizes.get(m.id)
              if (boxes.length && size) out.set(m.id, { boxes, ...size })
            }
            props.onErase(out)
          }}
        >
          Erase
        </button>
      </footer>
    </dialog>
  )
}
