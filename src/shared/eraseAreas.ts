import type { Stroke } from './edits'

/** An area on a photo, in 0–1 of its width (x, w) and height (y, h). */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}
/** A box kept relative to a corner of the photo it was drawn on (all shares of that photo's width and height). */
export interface Anchor {
  corner: 'tl' | 'tr' | 'bl' | 'br'
  dx: number
  dy: number
  w: number
  h: number
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
/** The box, moved and cut to lie inside the photo. */
function inside(b: Box): Box {
  const w = Math.min(1, Math.max(0, b.w))
  const h = Math.min(1, Math.max(0, b.h))
  return { x: Math.min(1 - w, clamp01(b.x)), y: Math.min(1 - h, clamp01(b.y)), w, h }
}

/** Text's box grown by a quarter of its height on every side (letters' edges and shadows), inside the photo. */
export function grow(box: Box, photoW: number, photoH: number): Box {
  const g = 0.25 * box.h * photoH
  const x0 = clamp01(box.x - g / photoW)
  const y0 = clamp01(box.y - g / photoH)
  const x1 = clamp01(box.x + box.w + g / photoW)
  const y1 = clamp01(box.y + box.h + g / photoH)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Whether the box is by an edge: its middle within a fifth of the photo from one of its edges. */
export function nearEdge(box: Box): boolean {
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  return cx <= 0.2 || cx >= 0.8 || cy <= 0.2 || cy >= 0.8
}

/** Keep a drawn box relative to its nearest corner. */
export function anchorBox(box: Box): Anchor {
  const right = box.x + box.w / 2 >= 0.5
  const bottom = box.y + box.h / 2 >= 0.5
  return {
    corner: `${bottom ? 'b' : 't'}${right ? 'r' : 'l'}` as Anchor['corner'],
    dx: right ? 1 - box.x - box.w : box.x,
    dy: bottom ? 1 - box.y - box.h : box.y,
    w: box.w,
    h: box.h
  }
}

/**
 * The anchored box on a photo of another size: the same corner, and the same offset and size as drawn, scaled by how the
 * photos' shorter sides compare (a logo stays the same share of the photo); always inside it.
 */
export function placeBox(
  a: Anchor,
  photoW: number,
  photoH: number,
  drawnW: number,
  drawnH: number
): Box {
  const k = Math.min(photoW, photoH) / Math.min(drawnW, drawnH)
  const w = Math.min(photoW, a.w * drawnW * k)
  const h = Math.min(photoH, a.h * drawnH * k)
  const dx = a.dx * drawnW * k
  const dy = a.dy * drawnH * k
  const x = a.corner.endsWith('r') ? photoW - dx - w : dx
  const y = a.corner.startsWith('b') ? photoH - dy - h : dy
  return inside({ x: x / photoW, y: y / photoH, w: w / photoW, h: h / photoH })
}

/**
 * Erase-brush strokes (0–1 of the photo; r a share of its long side) covering the box. The box is cut into lanes along
 * its longer side, none taller than half its length; each lane gets one stroke of radius 0.55 × the lane, its ends 0.22 ×
 * the lane in from the box's ends, which reaches the corners and spills little.
 */
export function boxStrokes(box: Box, photoW: number, photoH: number): Stroke[] {
  const bx = box.x * photoW
  const by = box.y * photoH
  const bw = box.w * photoW
  const bh = box.h * photoH
  const across = bw >= bh // lanes run left to right
  const long = Math.max(bw, bh)
  const short = Math.min(bw, bh)
  if (!(long > 0)) return []
  const n = Math.max(1, Math.ceil(short / (long / 2)))
  const lane = short / n
  const r = 0.55 * lane
  const inset = Math.min(0.22 * lane, long / 2)
  const side = Math.max(photoW, photoH)
  const out: Stroke[] = []
  for (let j = 0; j < n; j++) {
    const c = (j + 0.5) * lane
    const ends: [number, number][] = across
      ? [
          [bx + inset, by + c],
          [bx + bw - inset, by + c]
        ]
      : [
          [bx + c, by + inset],
          [bx + c, by + bh - inset]
        ]
    out.push({ pts: ends.map(([x, y]) => [x / photoW, y / photoH]), r: r / side, amount: 1 })
  }
  return out
}

/** How close (px) two areas may be and still count as touching. */
const TOUCH = 1

/**
 * The areas in groups that overlap or touch (one after another counts): each group is erased as one, so a caption's
 * lines are filled from the photo around them rather than from each other's letters.
 */
export function groupBoxes(boxes: Box[], photoW: number, photoH: number): Box[][] {
  const near = (a: Box, b: Box): boolean => {
    const gx = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)) * photoW
    const gy = Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h)) * photoH
    return gx <= TOUCH && gy <= TOUCH
  }
  const group = boxes.map((_, i) => i)
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])))
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++)
      if (near(boxes[i], boxes[j])) group[root(i)] = root(j)
  const out = new Map<number, Box[]>()
  boxes.forEach((b, i) => out.set(root(i), [...(out.get(root(i)) ?? []), b]))
  return [...out.values()]
}
