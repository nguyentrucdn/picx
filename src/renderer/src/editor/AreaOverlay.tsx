import { useState } from 'react'
import {
  MAX_TAPS,
  outputToSource,
  sourceToOutput,
  type Area,
  type EditParams,
  type Point
} from '@shared/edits'
import type { BrushState } from './areas'

type Handle = 'start' | 'end' | 'centre' | 'width' | 'height'

/**
 * Over the photo while an area is selected: handles for a gradient (its start and end) or a radial area (centre and
 * edges), the clicks of Tap to select, and the brush when it is on. Positions are kept on the original photo, like
 * retouching.
 */
export function AreaOverlay(props: {
  area: Area
  params: EditParams
  srcW: number
  srcH: number
  width: number
  height: number
  brush: BrushState
  /** The photo's long side, in screen pixels. */
  unit: number
  onChange(a: Area, key?: string): void
  onCommit(): void
}): React.JSX.Element {
  const { area: a, params: p, srcW, srcH, width: W, height: H } = props
  const [drag, setDrag] = useState<Handle | null>(null)
  const [stroke, setStroke] = useState<Point[] | null>(null)
  const L = Math.max(srcW, srcH)
  const toScreen = (x: number, y: number): Point => {
    const [ox, oy] = sourceToOutput(srcW, srcH, p, x, y)
    return [ox * W, oy * H]
  }
  const fromEvent = (e: React.PointerEvent): Point => {
    const svg = (e.currentTarget as Element).closest('svg')!
    const r = svg.getBoundingClientRect()
    return outputToSource(srcW, srcH, p, (e.clientX - r.left) / W, (e.clientY - r.top) / H)
  }
  const start = (h: Handle) => (e: React.PointerEvent<SVGCircleElement>) => {
    e.stopPropagation()
    setDrag(h)
    e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId)
  }
  const move = (h: Handle, pt: Point): void => {
    const key = `area-${a.id}-geo`
    if (h === 'start' && a.gradient)
      props.onChange({ ...a, gradient: { ...a.gradient, x1: pt[0], y1: pt[1] } }, key)
    if (h === 'end' && a.gradient)
      props.onChange({ ...a, gradient: { ...a.gradient, x2: pt[0], y2: pt[1] } }, key)
    if (h === 'centre' && a.radial)
      props.onChange({ ...a, radial: { ...a.radial, cx: pt[0], cy: pt[1] } }, key)
    if ((h === 'width' || h === 'height') && a.radial) {
      // a radius: the distance from the centre along the ellipse's own axis, in long-side units
      const r = a.radial
      const rad = (r.angle * Math.PI) / 180
      const dx = ((pt[0] - r.cx) * srcW) / L
      const dy = ((pt[1] - r.cy) * srcH) / L
      const u = Math.abs(Math.cos(rad) * dx + Math.sin(rad) * dy)
      const v = Math.abs(-Math.sin(rad) * dx + Math.cos(rad) * dy)
      props.onChange(
        {
          ...a,
          radial: h === 'width' ? { ...r, rx: Math.max(0.01, u) } : { ...r, ry: Math.max(0.01, v) }
        },
        key
      )
    }
  }

  const brushing = !!props.brush.mode
  const tapping = !brushing && !!a.ai?.points
  const handles: React.JSX.Element[] = []
  if (a.ai?.points)
    a.ai.points.forEach((q, i) => {
      const [x, y] = toScreen(q.x, q.y)
      handles.push(
        <circle
          key={`t${i}`}
          className={`tap-point ${q.on ? '' : 'off'}`}
          data-testid="tap-point"
          cx={x}
          cy={y}
          r={6}
        />
      )
    })
  let outline = ''
  if (a.kind === 'gradient' && a.gradient && !brushing) {
    const g = a.gradient
    const [s1, s2] = [toScreen(g.x1, g.y1), toScreen(g.x2, g.y2)]
    outline = `M${s1[0]},${s1[1]} L${s2[0]},${s2[1]}`
    handles.push(
      <circle
        key="s"
        data-testid="gradient-start"
        className="area-handle"
        cx={s1[0]}
        cy={s1[1]}
        r={8}
        onPointerDown={start('start')}
      />,
      <circle
        key="e"
        data-testid="gradient-end"
        className="area-handle hollow"
        cx={s2[0]}
        cy={s2[1]}
        r={8}
        onPointerDown={start('end')}
      />
    )
  }
  if (a.kind === 'radial' && a.radial && !brushing) {
    const r = a.radial
    const rad = (r.angle * Math.PI) / 180
    const on = (t: number): Point => {
      const ex = Math.cos(t) * r.rx
      const ey = Math.sin(t) * r.ry
      return toScreen(
        r.cx + ((Math.cos(rad) * ex - Math.sin(rad) * ey) * L) / srcW,
        r.cy + ((Math.sin(rad) * ex + Math.cos(rad) * ey) * L) / srcH
      )
    }
    outline = Array.from({ length: 49 }, (_, i) => on((i / 48) * Math.PI * 2))
      .map((q, i) => `${i ? 'L' : 'M'}${q[0]},${q[1]}`)
      .join(' ')
    const c = toScreen(r.cx, r.cy)
    const [ex, ey] = [on(0), on(Math.PI / 2)]
    handles.push(
      <circle
        key="c"
        data-testid="radial-centre"
        className="area-handle"
        cx={c[0]}
        cy={c[1]}
        r={9}
        onPointerDown={start('centre')}
      />,
      <circle
        key="x"
        data-testid="radial-width"
        className="area-handle hollow"
        cx={ex[0]}
        cy={ex[1]}
        r={7}
        onPointerDown={start('width')}
      />,
      <circle
        key="y"
        data-testid="radial-height"
        className="area-handle hollow"
        cx={ey[0]}
        cy={ey[1]}
        r={7}
        onPointerDown={start('height')}
      />
    )
  }
  return (
    <svg
      className={`area-overlay ${brushing ? 'brushing' : ''} ${tapping ? 'tapping' : ''}`}
      width={W}
      height={H}
      data-testid="area-overlay"
      onPointerDown={(e) => {
        if (tapping && a.ai?.points && a.ai.points.length < MAX_TAPS) {
          const [x, y] = fromEvent(e)
          if (x < 0 || y < 0 || x > 1 || y > 1) return
          props.onChange({
            ...a,
            ai: { ...a.ai, points: [...a.ai.points, { x, y, on: !e.altKey }], pick: null }
          })
          return
        }
        if (!brushing) return
        e.currentTarget.setPointerCapture(e.pointerId)
        setStroke([fromEvent(e)])
      }}
      onPointerMove={(e) => {
        if (drag) move(drag, fromEvent(e))
        else if (stroke) setStroke([...stroke, fromEvent(e)])
      }}
      onPointerUp={() => {
        if (drag) {
          setDrag(null)
          props.onCommit()
        }
        if (stroke && props.brush.mode) {
          const which = props.brush.mode
          props.onChange({
            ...a,
            strokes: {
              ...a.strokes,
              [which]: [...a.strokes[which], { pts: stroke, r: props.brush.size, amount: 1 }]
            }
          })
          setStroke(null)
        }
      }}
    >
      {outline && <path d={outline} className="area-outline" />}
      {stroke && (
        <polyline
          className="area-stroke"
          points={stroke.map((q) => toScreen(q[0], q[1]).join(',')).join(' ')}
          strokeWidth={props.brush.size * 2 * props.unit}
        />
      )}
      {handles}
    </svg>
  )
}
