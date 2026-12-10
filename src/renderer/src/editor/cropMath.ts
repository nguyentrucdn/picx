import type { CropRect } from '@shared/edits'

export type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
export const MIN_CROP = 0.05

/**
 * Largest rect of `aspect` (width/height in frame pixels) inside `r`, centred in it.
 * `frameAspect` = frame width / frame height; rects are normalised to the frame.
 */
export function fitAspect(r: CropRect, aspect: number, frameAspect: number): CropRect {
  const ratio = aspect / frameAspect // normalised w / h
  let w = r.w
  let h = w / ratio
  if (h > r.h) {
    h = r.h
    w = h * ratio
  }
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }
}

/**
 * The crop after dragging handle `h` by (dx, dy) (normalised). With an aspect, the corner or edge
 * opposite the handle stays fixed, the result keeps the aspect, stays inside the frame and is never
 * smaller than MIN_CROP on either side.
 */
export function dragCrop(
  h: Handle,
  r: CropRect,
  dx: number,
  dy: number,
  aspect: number | null,
  frameAspect: number
): CropRect {
  let { x, y, w, h: ht } = r
  if (h === 'move') {
    return {
      x: Math.min(1 - w, Math.max(0, x + dx)),
      y: Math.min(1 - ht, Math.max(0, y + dy)),
      w,
      h: ht
    }
  }
  const right = x + w
  const bottom = y + ht
  if (h.includes('w')) {
    x = Math.min(right - MIN_CROP, Math.max(0, x + dx))
    w = right - x
  }
  if (h.includes('e')) w = Math.min(1 - x, Math.max(MIN_CROP, w + dx))
  if (h.includes('n')) {
    y = Math.min(bottom - MIN_CROP, Math.max(0, y + dy))
    ht = bottom - y
  }
  if (h.includes('s')) ht = Math.min(1 - y, Math.max(MIN_CROP, ht + dy))
  if (!aspect) return { x, y, w, h: ht }

  const ratio = aspect / frameAspect // normalised w / h
  const anchorRight = h.includes('w')
  const anchorBottom = h.includes('n')
  // width drives for handles with a horizontal part; height for the top/bottom edges
  if (h.includes('e') || h.includes('w')) ht = w / ratio
  else w = ht * ratio
  // the fixed corner/edge: (left|right, top|bottom)
  const ax = anchorRight ? right : r.x
  const ay = anchorBottom ? bottom : r.y
  const maxW = anchorRight ? ax : 1 - ax
  const maxH = anchorBottom ? ay : 1 - ay
  const shrink = Math.min(1, maxW / w, maxH / ht)
  w *= shrink
  ht *= shrink
  const grow = Math.max(1, MIN_CROP / w, MIN_CROP / ht)
  w = Math.min(w * grow, maxW)
  ht = Math.min(ht * grow, maxH)
  return { x: anchorRight ? ax - w : ax, y: anchorBottom ? ay - ht : ay, w, h: ht }
}
