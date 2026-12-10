import { useRef, useState } from 'react'
import { curveLut, IDENTITY_CURVE, type Curves, type Point } from '@shared/edits'

const SIZE = 200
const CHANNELS: [keyof Curves, string, string][] = [
  ['rgb', 'RGB', '#e8e8ea'],
  ['r', 'Red', '#ff5a52'],
  ['g', 'Green', '#4cd964'],
  ['b', 'Blue', '#5b8cff']
]

/** Curves: click to add a point, drag to move it, double-click to remove it. The end points only move up and down. */
export function CurvesEditor(props: {
  curves: Curves
  onChange(c: Curves, key?: string): void
  onCommit(): void
}): React.JSX.Element {
  const [ch, setCh] = useState<keyof Curves>('rgb')
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<number | null>(null)
  const pts = props.curves[ch]
  const lut = curveLut(pts)
  const colour = CHANNELS.find((c) => c[0] === ch)![2]

  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = svg.current!.getBoundingClientRect()
    return [
      Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))
    ]
  }
  const set = (next: Point[]): void =>
    props.onChange({ ...props.curves, [ch]: next }, `curve-${ch}`)
  const move = (i: number, p: Point): void => {
    const next = pts.map((q) => [...q] as Point)
    const lo = i === 0 ? 0 : pts[i - 1][0] + 0.01
    const hi = i === pts.length - 1 ? 1 : pts[i + 1][0] - 0.01
    next[i] = [i === 0 ? 0 : i === pts.length - 1 ? 1 : Math.min(hi, Math.max(lo, p[0])), p[1]]
    set(next)
  }

  return (
    <div className="curves">
      <div className="presets">
        {CHANNELS.map(([id, label]) => (
          <button key={id} className={ch === id ? 'on' : ''} onClick={() => setCh(id)}>
            {label}
          </button>
        ))}
        <button
          className="ghost small"
          onClick={() => (set(IDENTITY_CURVE), props.onCommit())}
          disabled={pts.length === 2 && pts[0][1] === 0 && pts[1][1] === 1}
        >
          Reset curve
        </button>
      </div>
      <svg
        ref={svg}
        data-testid="curves"
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="curves-graph"
        onPointerDown={(e) => {
          const p = at(e)
          // near an existing point: drag it; otherwise add one on the curve where clicked
          const near = pts.findIndex((q) => Math.abs(q[0] - p[0]) < 0.04)
          if (near >= 0) drag.current = near
          else {
            const next = [...pts, [p[0], lut[Math.round(p[0] * 255)] / 255] as Point].sort(
              (a, b) => a[0] - b[0]
            )
            if (next.length > 16) return
            drag.current = next.findIndex((q) => q[0] === p[0])
            set(next)
          }
          ;(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => drag.current !== null && move(drag.current, at(e))}
        onDoubleClick={(e) => {
          // the pointer is captured by the graph, so a point's double-click arrives here
          const p = at(e)
          const i = pts.findIndex((q) => Math.abs(q[0] - p[0]) < 0.04)
          if (i <= 0 || i === pts.length - 1) return
          set(pts.filter((_, k) => k !== i))
          props.onCommit()
        }}
        onPointerUp={() => {
          if (drag.current !== null) props.onCommit()
          drag.current = null
        }}
      >
        {[0.25, 0.5, 0.75].map((g) => (
          <g key={g} className="curves-grid">
            <line x1={g * SIZE} y1={0} x2={g * SIZE} y2={SIZE} />
            <line x1={0} y1={g * SIZE} x2={SIZE} y2={g * SIZE} />
          </g>
        ))}
        <line x1={0} y1={SIZE} x2={SIZE} y2={0} className="curves-diagonal" />
        <polyline
          fill="none"
          stroke={colour}
          strokeWidth={2}
          points={Array.from(lut, (v, i) => `${(i / 255) * SIZE},${SIZE - (v / 255) * SIZE}`).join(
            ' '
          )}
        />
        {pts.map((q, i) => (
          <circle
            key={i}
            data-testid="curve-point"
            cx={q[0] * SIZE}
            cy={SIZE - q[1] * SIZE}
            r={5}
            fill={colour}
          />
        ))}
      </svg>
    </div>
  )
}
