import { useEffect, useRef, useState } from 'react'
import type { ModelInfo } from '@shared/models'
import { sizeText } from './aiParts'
import {
  outputToSource,
  type EditParams,
  type Mark,
  type Sticker,
  type Stroke
} from '@shared/edits'
import { pickSource } from './retouch'
import { StickerPicker } from './StickerPicker'
import { ACCESSORIES, artUrl } from './accessories'

export type Tool = 'spot' | 'eye' | 'lighten' | 'darken' | 'erase' | Mark['type']
const COLORS = ['#ff3b30', '#ffcc00', '#34c759', '#0a84ff', '#ffffff', '#000000']
const RETOUCH: [Tool, string, string][] = [
  ['spot', 'Spot', 'Click a spot to remove it'],
  ['eye', 'Red-eye', 'Click a red pupil'],
  ['lighten', 'Lighten', 'Paint over what should be brighter'],
  ['darken', 'Darken', 'Paint over what should be darker'],
  ['erase', 'Erase', 'Paint over something to remove it']
]
const MARKUP: [Tool, string, string][] = [
  ['arrow', 'Arrow', 'Drag from start to tip'],
  ['box', 'Box', 'Drag across what to frame'],
  ['text', 'Text', 'Click where the text goes'],
  ['hide', 'Hide', 'Drag across what to make unreadable'],
  ['draw', 'Pen', 'Draw on the photo']
]
const DRAGGED: Tool[] = ['arrow', 'box', 'hide']
const ROUND: Tool[] = ['spot', 'eye', 'lighten', 'darken', 'erase']
const NAMES: Record<Mark['type'], string> = {
  arrow: 'Arrow',
  box: 'Box',
  text: 'Text',
  hide: 'Hidden part',
  draw: 'Drawing'
}

export interface ToolState {
  tool: Tool | null
  /** Radius, as a fraction of the photo's long side. */
  size: number
  color: string
}

/** The panel's Retouch or Markup tab. */
export function ToolPanel(props: {
  part: 'retouch' | 'markup'
  state: ToolState
  params: EditParams
  onState(s: ToolState): void
  onChange(p: EditParams): void
  /** Put a sticker in the middle of the photo. */
  onAddSticker(t: Pick<Sticker, 'kind' | 'id'>): void
  /** Put this accessory on every face, or take it off them when it is on. */
  onFaceFun(id: string): void
  /** The accessory whose faces are being looked for. */
  finding: string | null
  /** The erase model (null when the catalog has none), and the erasures whose patch is being made. */
  eraseModel: ModelInfo | null
  erasing: Set<string>
}): React.JSX.Element {
  const { state, params } = props
  const pick = (t: Tool): void => props.onState({ ...state, tool: state.tool === t ? null : t })
  const em = props.eraseModel
  const eraseBadge =
    !em || em.state.kind === 'ready'
      ? null
      : em.state.kind === 'downloading'
        ? `${Math.round(em.state.fraction * 100)} %`
        : `↓ ${sizeText(em.entry.bytes)}`
  const buttons = (list: [Tool, string, string][]): React.JSX.Element => (
    <div className="presets ai-parts">
      {list
        .filter(([t]) => t !== 'erase' || em)
        .map(([t, label, hint]) => (
          <button
            key={t}
            className={state.tool === t ? 'on' : ''}
            title={
              t === 'erase' && em && em.state.kind !== 'ready'
                ? `Needs ${em.entry.name} (${sizeText(em.entry.bytes)}, ${em.entry.licence}): click to download`
                : hint
            }
            onClick={() => {
              if (
                t === 'erase' &&
                em &&
                em.state.kind !== 'ready' &&
                em.state.kind !== 'downloading'
              )
                void window.picx.addModel(em.entry.id)
              pick(t)
            }}
            data-testid={`tool-${t}`}
          >
            {label}
            {t === 'erase' && eraseBadge && <span className="badge">{eraseBadge}</span>}
          </button>
        ))}
    </div>
  )
  const hint = [...RETOUCH, ...MARKUP].find(([t]) => t === state.tool)?.[2]
  const inMarkup = MARKUP.some(([t]) => t === state.tool)
  const sizeSlider = (
    <label className="slider">
      <span>Size</span>
      <span />
      <input
        type="range"
        aria-label="Brush size"
        min={4}
        max={120}
        value={state.size * 1000}
        onChange={(e) => props.onState({ ...state, size: Number(e.target.value) / 1000 })}
      />
    </label>
  )
  const retouched =
    params.spots.length + params.eyes.length + params.strokes.length + params.erasures.length
  return (
    <>
      {props.part === 'retouch' && (
        <section>
          <h4>Retouch</h4>
          {buttons(RETOUCH)}
          {state.tool && ROUND.includes(state.tool) && (
            <>
              <p className="muted tool-hint">{hint}. Esc when done.</p>
              {sizeSlider}
            </>
          )}
          {params.erasures.length > 0 && (
            <div className="presets">
              {params.erasures.map((e, i) => (
                <button
                  key={e.id}
                  className="ghost small"
                  title="Put it back"
                  data-testid="erasure"
                  onClick={() =>
                    props.onChange({
                      ...params,
                      erasures: params.erasures.filter((x) => x.id !== e.id)
                    })
                  }
                >
                  {props.erasing.has(e.id) ? (
                    <span className="area-finding" data-testid="erasing">
                      Erasing…
                    </span>
                  ) : (
                    `Erased ${i + 1}`
                  )}{' '}
                  ✕
                </button>
              ))}
            </div>
          )}
          {retouched > 0 && (
            <button
              className="ghost"
              onClick={() =>
                props.onChange({ ...params, spots: [], eyes: [], strokes: [], erasures: [] })
              }
            >
              Remove all retouching
            </button>
          )}
        </section>
      )}
      {props.part === 'markup' && (
        <section>
          <h4>Markup</h4>
          {buttons(MARKUP)}
          {inMarkup && (
            <>
              <p className="muted tool-hint">{hint}. Esc when done.</p>
              {state.tool === 'draw' && sizeSlider}
              {state.tool !== 'hide' && (
                <div className="swatches">
                  {COLORS.map((c) => (
                    <button
                      key={c}
                      aria-label={`Colour ${c}`}
                      className={state.color === c ? 'on' : ''}
                      style={{ background: c }}
                      onClick={() => props.onState({ ...state, color: c })}
                    />
                  ))}
                </div>
              )}
            </>
          )}
          <h4>Stickers</h4>
          <StickerPicker onPick={(e) => props.onAddSticker({ kind: 'emoji', id: e })} />
          <h4>Face fun</h4>
          <div className="face-fun" aria-busy={!!props.finding}>
            {ACCESSORIES.map((a) => {
              const on = params.stickers.some((t) => t.kind === 'art' && t.id === a.id)
              return (
                <button
                  key={a.id}
                  aria-label={a.name}
                  aria-pressed={on}
                  title={on ? `${a.name}: tap to take off` : a.name}
                  className={`${on ? 'on' : ''} ${props.finding === a.id ? 'finding' : ''}`}
                  disabled={!!props.finding}
                  onClick={() => props.onFaceFun(a.id)}
                >
                  <img alt="" src={artUrl(a.id)} />
                </button>
              )
            })}
          </div>
          {params.marks.length > 0 && (
            <div className="presets">
              {params.marks.map((m, i) => (
                <button
                  key={i}
                  className="ghost small"
                  title="Remove"
                  data-testid="mark"
                  onClick={() =>
                    props.onChange({ ...params, marks: params.marks.filter((_, k) => k !== i) })
                  }
                >
                  {m.type === 'text' ? `“${m.text.slice(0, 12)}”` : NAMES[m.type]} ✕
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  )
}

/** Over the photo while a tool is on: turns clicks and drags into edits. */
export function ToolOverlay(props: {
  state: ToolState & { tool: Tool }
  params: EditParams
  source: ImageBitmap
  /** CSS size of the photo on screen, and how many CSS pixels the original's long side is there. */
  width: number
  height: number
  unit: number
  onChange(p: EditParams, coalesce?: string): void
  onCommit(): void
}): React.JSX.Element {
  const { state, params, source } = props
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef(params)
  latest.current = params
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const [drag, setDrag] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
  const [typing, setTyping] = useState<{ x: number; y: number; text: string } | null>(null)
  /** The erase brush's stroke while it is painted, on screen. */
  const [trail, setTrail] = useState<{ pts: { x: number; y: number }[]; r: number } | null>(null)
  useEffect(() => {
    setTyping(null)
    setDrag(null)
  }, [state.tool])

  /** Pointer → CSS pixels on the photo. */
  const at = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = box.current!.getBoundingClientRect()
    return {
      x: Math.min(r.width, Math.max(0, e.clientX - r.left)),
      y: Math.min(r.height, Math.max(0, e.clientY - r.top))
    }
  }
  const src = (q: { x: number; y: number }): [number, number] =>
    outputToSource(source.width, source.height, params, q.x / props.width, q.y / props.height)
  const mark = (type: Mark['type'], a: [number, number], b: [number, number], text = ''): void => {
    props.onChange({
      ...latest.current,
      marks: [
        ...latest.current.marks,
        { type, x1: a[0], y1: a[1], x2: b[0], y2: b[1], text, color: state.color }
      ]
    })
    props.onCommit()
  }

  const down = (e: React.PointerEvent): void => {
    if (e.button !== 0 || typing) return
    e.preventDefault()
    const p0 = at(e)
    const [x, y] = src(p0)
    const r = state.size
    if (state.tool === 'spot') {
      const s = Math.min(1, 700 / Math.max(source.width, source.height))
      const c = new OffscreenCanvas(
        Math.max(1, Math.round(source.width * s)),
        Math.max(1, Math.round(source.height * s))
      )
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(source, 0, 0, c.width, c.height)
      const from = pickSource(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, {
        x,
        y,
        r
      })
      props.onChange({ ...params, spots: [...params.spots, { x, y, r, ...from }] })
      return props.onCommit()
    }
    if (state.tool === 'eye') {
      props.onChange({ ...params, eyes: [...params.eyes, { x, y, r }] })
      return props.onCommit()
    }
    if (state.tool === 'text') return setTyping({ ...p0, text: '' })

    if (DRAGGED.includes(state.tool)) {
      let to = p0
      setDrag({ x1: p0.x, y1: p0.y, x2: p0.x, y2: p0.y })
      track(
        (ev) => {
          to = at(ev)
          setDrag({ x1: p0.x, y1: p0.y, x2: to.x, y2: to.y })
        },
        () => {
          setDrag(null)
          if (Math.hypot(to.x - p0.x, to.y - p0.y) > 8)
            mark(state.tool as Mark['type'], src(p0), src(to))
        }
      )
      return
    }
    if (state.tool === 'draw') {
      // the pen: one line, seen as it's drawn; its width is half the brush size
      const key = `draw-${e.timeStamp}`
      const before = params.marks
      const pts: [number, number][] = [[x, y]]
      let last = p0
      const show = (): void =>
        props.onChange(
          {
            ...latest.current,
            marks: [
              ...before,
              {
                type: 'draw',
                x1: x,
                y1: y,
                x2: x,
                y2: y,
                text: '',
                color: state.color,
                pts: [...pts],
                size: r / 2
              }
            ]
          },
          key
        )
      show()
      track(
        (ev) => {
          const q = at(ev)
          if (Math.hypot(q.x - last.x, q.y - last.y) < 2 || pts.length >= 3000) return
          last = q
          pts.push(src(q))
          show()
        },
        () => props.onCommit()
      )
      return
    }
    if (state.tool === 'erase') {
      // one erasure per stroke: shown as it's painted, filled in by the erase model when let go
      const pts: [number, number][] = [[x, y]]
      const screen = [p0]
      let last = p0
      setTrail({ pts: [p0], r })
      track(
        (ev) => {
          const q = at(ev)
          setCursor(q)
          if (Math.hypot(q.x - last.x, q.y - last.y) < 3 || pts.length >= 3000) return
          last = q
          pts.push(src(q))
          screen.push(q)
          setTrail({ pts: [...screen], r })
        },
        () => {
          setTrail(null)
          const id = `e${e.timeStamp.toString(36).replace('.', '')}${pts.length}`
          props.onChange({
            ...latest.current,
            erasures: [...latest.current.erasures, { id, strokes: [{ pts, r, amount: 1 }] }].slice(
              -50
            )
          })
          props.onCommit()
        }
      )
      return
    }
    // a brush: one stroke, seen as it's painted
    const key = `stroke-${Date.now()}`
    const before = params.strokes
    const stroke: Stroke = { pts: [[x, y]], r, amount: state.tool === 'lighten' ? 0.6 : -0.6 }
    let last = p0
    const show = (): void =>
      props.onChange(
        { ...latest.current, strokes: [...before, { ...stroke, pts: [...stroke.pts] }] },
        key
      )
    show()
    track(
      (ev) => {
        const q = at(ev)
        setCursor(q)
        if (Math.hypot(q.x - last.x, q.y - last.y) < 3 || stroke.pts.length >= 3000) return
        last = q
        stroke.pts.push(src(q))
        show()
      },
      () => props.onCommit()
    )
  }
  const track = (move: (e: PointerEvent) => void, done: () => void): void => {
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      done()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const d = state.size * 2 * props.unit
  return (
    <div
      ref={box}
      className={`tool-overlay ${ROUND.includes(state.tool) ? 'round' : ''}`}
      data-testid="tool-overlay"
      onPointerDown={down}
      onPointerMove={(e) => setCursor(at(e))}
      onPointerLeave={() => setCursor(null)}
    >
      {cursor && ROUND.includes(state.tool) && (
        <div
          className="brush-ring"
          style={{ left: cursor.x - d / 2, top: cursor.y - d / 2, width: d, height: d }}
        />
      )}
      {trail && (
        <svg width="100%" height="100%">
          <polyline
            className="erase-trail"
            points={trail.pts.map((q) => `${q.x},${q.y}`).join(' ')}
            strokeWidth={trail.r * 2 * props.unit}
          />
        </svg>
      )}
      {drag && (
        <svg width="100%" height="100%">
          {state.tool === 'arrow' ? (
            <line {...drag} stroke={state.color} strokeWidth={3} />
          ) : (
            <rect
              x={Math.min(drag.x1, drag.x2)}
              y={Math.min(drag.y1, drag.y2)}
              width={Math.abs(drag.x2 - drag.x1)}
              height={Math.abs(drag.y2 - drag.y1)}
              fill="none"
              stroke={state.tool === 'hide' ? '#fff' : state.color}
              strokeWidth={2}
              strokeDasharray={state.tool === 'hide' ? '6 4' : undefined}
            />
          )}
        </svg>
      )}
      {typing && (
        <input
          className="text-mark"
          autoFocus
          aria-label="Text"
          value={typing.text}
          maxLength={300}
          style={{
            left: typing.x,
            top: typing.y,
            fontSize: Math.max(12, props.unit * 0.035),
            color: state.color
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => setTyping({ ...typing, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            else if (e.key === 'Escape') setTyping(null)
          }}
          onBlur={() => {
            if (typing.text.trim()) mark('text', src(typing), src(typing), typing.text.trim())
            setTyping(null)
          }}
        />
      )}
    </div>
  )
}
