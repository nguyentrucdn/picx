import { useRef } from 'react'
import type { CropRect } from '@shared/edits'
import { dragCrop, type Handle } from './cropMath'

/** Draggable crop rectangle over the full frame. `aspect` is width/height in frame pixels (null = free). */
export function CropOverlay(props: {
  rect: CropRect
  aspect: number | null
  frameAspect: number
  onChange(r: CropRect): void
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ h: Handle; x: number; y: number; r: CropRect } | null>(null)

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d || !box.current) return
    const b = box.current.getBoundingClientRect()
    props.onChange(
      dragCrop(
        d.h,
        d.r,
        (e.clientX - d.x) / b.width,
        (e.clientY - d.y) / b.height,
        props.aspect,
        props.frameAspect
      )
    )
  }

  const start = (h: Handle) => (e: React.PointerEvent) => {
    e.stopPropagation()
    ;(e.target as Element).setPointerCapture(e.pointerId)
    drag.current = { h, x: e.clientX, y: e.clientY, r: props.rect }
  }
  const { x, y, w, h } = props.rect
  return (
    <div
      className="crop-layer"
      ref={box}
      onPointerMove={onMove}
      onPointerUp={() => (drag.current = null)}
      data-testid="crop"
    >
      <div
        className="crop-rect"
        style={{
          left: `${x * 100}%`,
          top: `${y * 100}%`,
          width: `${w * 100}%`,
          height: `${h * 100}%`
        }}
        onPointerDown={start('move')}
      >
        <div className="crop-grid" />
        {(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as Handle[]).map((hd) => (
          <div key={hd} className={`crop-handle h-${hd}`} onPointerDown={start(hd)} />
        ))}
      </div>
    </div>
  )
}
