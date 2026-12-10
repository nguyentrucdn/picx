import type { Eye, Spot } from '@shared/edits'

/** Square patches of RGBA pixels, `n` a side; the round part of radius n/2 is what changes. */
type Pixels = Uint8ClampedArray

const inRing = (d: number, r: number): boolean => d >= r * 0.82 && d < r

/** Paint `from` over `patch`, with a soft border and its colour shifted to match what surrounds the spot. */
export function healPatch(patch: Pixels, from: Pixels, n: number): void {
  const r = n / 2
  const diff = [0, 0, 0]
  let ring = 0
  const each = (fn: (i: number, d: number) => void): void => {
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) fn((y * n + x) * 4, Math.hypot(x + 0.5 - r, y + 0.5 - r))
  }
  each((i, d) => {
    if (!inRing(d, r)) return
    ring++
    for (let c = 0; c < 3; c++) diff[c] += patch[i + c] - from[i + c]
  })
  each((i, d) => {
    if (d >= r) return
    const a = d < r * 0.7 ? 1 : (r - d) / (r * 0.3)
    for (let c = 0; c < 3; c++)
      patch[i + c] += (from[i + c] + (ring ? diff[c] / ring : 0) - patch[i + c]) * a
  })
}

/** Take the red out of a pupil; other colours stay. */
export function fixEye(patch: Pixels, n: number): void {
  const r = n / 2
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x + 0.5 - r, y + 0.5 - r)
      if (d >= r) continue
      const i = (y * n + x) * 4
      const [red, g, b] = [patch[i], patch[i + 1], patch[i + 2]]
      const redness = Math.min(1, Math.max(0, (red / (Math.max(g, b) + 1) - 1.25) / 0.35))
      const a = redness * Math.min(1, (r - d) / (r * 0.25))
      patch[i] += ((g + b) / 2 - red) * a
    }
}

/** Where to copy from to hide a spot: nearby, matching its surroundings and plain. All in 0–1 of the picture. */
export function pickSource(
  px: Pixels,
  w: number,
  h: number,
  spot: { x: number; y: number; r: number }
): { sx: number; sy: number } {
  const R = Math.max(2, spot.r * Math.max(w, h))
  const at = { x: spot.x * w, y: spot.y * h }
  const stats = (cx: number, cy: number, ring: boolean): { mean: number[]; spread: number } => {
    const sum = [0, 0, 0]
    let sq = 0
    let k = 0
    for (let y = Math.max(0, Math.floor(cy - R * 1.3)); y <= Math.min(h - 1, cy + R * 1.3); y++)
      for (let x = Math.max(0, Math.floor(cx - R * 1.3)); x <= Math.min(w - 1, cx + R * 1.3); x++) {
        const d = Math.hypot(x - cx, y - cy)
        if (ring ? d < R || d > R * 1.3 : d > R) continue
        const i = (y * w + x) * 4
        for (let c = 0; c < 3; c++) {
          sum[c] += px[i + c]
          sq += px[i + c] ** 2
        }
        k++
      }
    const mean = sum.map((v) => v / Math.max(1, k))
    return {
      mean,
      spread: Math.sqrt(Math.max(0, sq / Math.max(1, k) - mean.reduce((s, v) => s + v * v, 0)))
    }
  }
  const around = stats(at.x, at.y, true)
  let best = { sx: spot.x, sy: spot.y }
  let score = Infinity
  for (const dist of [2.3, 3.2])
    for (let k = 0; k < 16; k++) {
      const x = at.x + Math.cos((k * Math.PI) / 8) * R * dist
      const y = at.y + Math.sin((k * Math.PI) / 8) * R * dist
      if (x < R || y < R || x > w - R || y > h - R) continue
      const s = stats(x, y, false)
      const v = Math.hypot(...s.mean.map((m, c) => m - around.mean[c])) + s.spread * 1.5 + dist
      if (v < score) {
        score = v
        best = { sx: x / w, sy: y / h }
      }
    }
  return best
}

type Ctx = OffscreenCanvasRenderingContext2D

/** The photo with its spots and red eyes fixed. */
export function retouched(
  src: CanvasImageSource,
  w: number,
  h: number,
  spots: Spot[],
  eyes: Eye[]
): OffscreenCanvas {
  const out = new OffscreenCanvas(w, h)
  const ctx = out.getContext('2d', { willReadFrequently: true })! as Ctx
  ctx.drawImage(src, 0, 0)
  const patch = (
    x: number,
    y: number,
    r: number
  ): { px: ImageData; left: number; top: number; n: number } => {
    const n = Math.max(2, Math.round(r * 2 * Math.max(w, h)))
    const left = Math.round(x * w - n / 2)
    const top = Math.round(y * h - n / 2)
    return { px: ctx.getImageData(left, top, n, n), left, top, n }
  }
  for (const s of spots) {
    const to = patch(s.x, s.y, s.r)
    healPatch(to.px.data, patch(s.sx, s.sy, s.r).px.data, to.n)
    ctx.putImageData(to.px, to.left, to.top)
  }
  for (const e of eyes) {
    const to = patch(e.x, e.y, e.r)
    fixEye(to.px.data, to.n)
    ctx.putImageData(to.px, to.left, to.top)
  }
  return out
}
