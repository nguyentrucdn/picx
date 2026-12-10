import {
  borderInset,
  outputToSource,
  type EditParams,
  type Point,
  type Sticker
} from '@shared/edits'
import { photoAt, stickerAspect, stickerFrame } from './marks'

/**
 * Over the photo in the Markup tab: each sticker can be picked; the picked one shows a frame you drag to move it, a
 * corner to resize it, a handle above it to turn it, and ✕ to remove it.
 */
export function StickerOverlay(props: {
  params: EditParams
  srcW: number
  srcH: number
  width: number
  height: number
  selected: number | null
  onSelect(i: number | null): void
  onChange(p: EditParams, key?: string): void
  onCommit(): void
}): React.JSX.Element {
  const { params: p, srcW, srcH, width: W, height: H, selected } = props
  const at = photoAt(srcW, srcH, p, W, H)
  const b = borderInset(srcW, srcH, p, W, H)
  /** Screen pixels on the photo (CSS, relative to it) → a point of the original photo. */
  const toSource = (x: number, y: number): Point =>
    outputToSource(srcW, srcH, p, (x - b) / (W - 2 * b), (y - b) / (H - 2 * b))
  const geometry = (
    t: Sticker
  ): { m: DOMMatrix; hw: number; hh: number; pt: (x: number, y: number) => Point } => {
    const m = stickerFrame(srcW, srcH, t, at)
    const [hw, hh] = [t.size / 2, (t.size * stickerAspect(t)) / 2]
    const pt = (x: number, y: number): Point => {
      const q = m.transformPoint({ x, y })
      return [q.x, q.y]
    }
    return { m, hw, hh, pt }
  }

  /** Follow a drag from this pointer-down, as one undo step. */
  const drag = (
    e: React.PointerEvent,
    i: number,
    move: (t: Sticker, x: number, y: number) => Sticker
  ): void => {
    e.stopPropagation()
    e.preventDefault()
    props.onSelect(i)
    const box = (e.currentTarget as Element).closest('svg')!.getBoundingClientRect()
    const start = p
    const t0 = p.stickers[i]
    const key = `sticker-${i}-${e.timeStamp}`
    const onMove = (ev: PointerEvent): void => {
      const t = move(t0, ev.clientX - box.left, ev.clientY - box.top)
      props.onChange({ ...start, stickers: start.stickers.map((s, k) => (k === i ? t : s)) }, key)
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      props.onCommit()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const shapes = p.stickers.map((t, i) => {
    const { hw, hh, pt } = geometry(t)
    const corners = [pt(-hw, -hh), pt(hw, -hh), pt(hw, hh), pt(-hw, hh)]
    return (
      <polygon
        key={i}
        data-testid="sticker"
        className={`sticker-hit ${i === selected ? 'on' : ''}`}
        points={corners.map((q) => q.join(',')).join(' ')}
        onPointerDown={(e) => {
          const box = (e.currentTarget as Element).closest('svg')!.getBoundingClientRect()
          const s0 = toSource(e.clientX - box.left, e.clientY - box.top)
          drag(e, i, (t0, x, y) => {
            const s1 = toSource(x, y)
            const clamp = (v: number): number => Math.min(1, Math.max(0, v))
            return { ...t0, x: clamp(t0.x + s1[0] - s0[0]), y: clamp(t0.y + s1[1] - s0[1]) }
          })
        }}
      />
    )
  })

  let handles: React.JSX.Element | null = null
  const t = selected !== null ? p.stickers[selected] : undefined
  if (t && selected !== null) {
    const { m, hw, hh, pt } = geometry(t)
    const c = pt(0, 0)
    const corner = pt(hw, hh)
    const top = pt(0, -hh)
    // the turn handle sits 24px beyond the top edge, along the sticker's own up
    const len = Math.hypot(top[0] - c[0], top[1] - c[1]) || 1
    const knob: Point = [
      top[0] + ((top[0] - c[0]) / len) * 24,
      top[1] + ((top[1] - c[1]) / len) * 24
    ]
    const x = pt(hw, -hh)
    // turning on screen turns the sticker the other way when the photo is mirrored
    const sign = Math.sign(m.a * m.d - m.b * m.c) * (t.flip ? -1 : 1) || 1
    handles = (
      <>
        <line className="sticker-stalk" x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} />
        <circle
          data-testid="sticker-rotate"
          className="area-handle"
          cx={knob[0]}
          cy={knob[1]}
          r={7}
          onPointerDown={(e) => {
            const a0 = Math.atan2(knob[1] - c[1], knob[0] - c[0])
            drag(e, selected, (t0, px, py) => {
              const d = ((Math.atan2(py - c[1], px - c[0]) - a0) * 180) / Math.PI
              const angle = ((((t0.angle + sign * d + 180) % 360) + 360) % 360) - 180
              return { ...t0, angle: Math.round(angle * 10) / 10 }
            })
          }}
        />
        <circle
          data-testid="sticker-resize"
          className="area-handle hollow"
          cx={corner[0]}
          cy={corner[1]}
          r={7}
          onPointerDown={(e) => {
            const d0 = Math.hypot(corner[0] - c[0], corner[1] - c[1]) || 1
            drag(e, selected, (t0, px, py) => ({
              ...t0,
              size: Math.min(2, Math.max(0.02, (t0.size * Math.hypot(px - c[0], py - c[1])) / d0))
            }))
          }}
        />
        <foreignObject x={x[0] - 11} y={x[1] - 11} width={22} height={22}>
          <button
            className="sticker-remove"
            aria-label="Remove sticker"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              props.onSelect(null)
              props.onChange({ ...p, stickers: p.stickers.filter((_, k) => k !== selected) })
              props.onCommit()
            }}
          >
            ✕
          </button>
        </foreignObject>
      </>
    )
  }

  return (
    <svg className="sticker-overlay" width={W} height={H} data-testid="sticker-overlay">
      {selected !== null && (
        <rect
          className="sticker-away"
          width={W}
          height={H}
          onPointerDown={() => props.onSelect(null)}
        />
      )}
      {shapes}
      {handles}
    </svg>
  )
}
