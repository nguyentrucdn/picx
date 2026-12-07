/** Non-destructive edit parameters and the geometry shared by the preview and the export. */

export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

export interface EditParams {
  exposure: number
  contrast: number
  highlights: number
  shadows: number
  temperature: number
  tint: number
  vibrance: number
  saturation: number
  rotate90: 0 | 1 | 2 | 3
  straighten: number
  flipH: boolean
  flipV: boolean
  crop: CropRect | null
  preset: string | null
}

export const DEFAULT_EDITS: EditParams = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
  rotate90: 0,
  straighten: 0,
  flipH: false,
  flipV: false,
  crop: null,
  preset: null
}

export const RANGES = {
  exposure: [-3, 3],
  contrast: [-100, 100],
  highlights: [-100, 100],
  shadows: [-100, 100],
  temperature: [-100, 100],
  tint: [-100, 100],
  vibrance: [-100, 100],
  saturation: [-100, 100],
  straighten: [-45, 45]
} as const

export type Adjustment = keyof typeof RANGES

export const PRESETS: Record<string, Partial<EditParams>> = {
  vivid: { contrast: 20, vibrance: 35, saturation: 10 },
  warm: { temperature: 30, tint: 5, vibrance: 10 },
  cool: { temperature: -30, vibrance: 10 },
  mono: { saturation: -100, contrast: 15 },
  fade: { contrast: -25, shadows: 25, saturation: -20 },
  punch: { contrast: 35, highlights: -20, shadows: 20, vibrance: 20 }
}

export const PRESET_LABELS: Record<string, string> = {
  vivid: 'Vivid',
  warm: 'Warm',
  cool: 'Cool',
  mono: 'Mono',
  fade: 'Fade',
  punch: 'Punch'
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const MIN_CROP = 0.01

function normalizeCrop(c: unknown): CropRect | null {
  if (!c || typeof c !== 'object') return null
  const r = c as Record<string, unknown>
  const x = clamp(num(r.x), 0, 1)
  const y = clamp(num(r.y), 0, 1)
  const w = Math.min(num(r.w), 1 - x)
  const h = Math.min(num(r.h), 1 - y)
  return w >= MIN_CROP && h >= MIN_CROP ? { x, y, w, h } : null
}

/** Validate anything (stored JSON, IPC input) into a complete EditParams. */
export function normalizeEdits(x: unknown): EditParams {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const p: EditParams = { ...DEFAULT_EDITS }
  for (const k of Object.keys(RANGES) as Adjustment[]) {
    const [lo, hi] = RANGES[k]
    p[k] = clamp(num(o[k]), lo, hi)
  }
  p.rotate90 = (clamp(Math.round(num(o.rotate90)), 0, 3) as 0 | 1 | 2 | 3)
  p.flipH = !!o.flipH
  p.flipV = !!o.flipV
  p.crop = normalizeCrop(o.crop)
  p.preset = typeof o.preset === 'string' && o.preset in PRESETS ? o.preset : null
  return p
}

const fullCrop = (c: CropRect | null): boolean => !c || (c.x <= 0 && c.y <= 0 && c.w >= 1 && c.h >= 1)

export function isIdentity(p: EditParams): boolean {
  return (
    (Object.keys(RANGES) as Adjustment[]).every((k) => p[k] === 0) &&
    p.rotate90 === 0 &&
    !p.flipH &&
    !p.flipV &&
    fullCrop(p.crop)
  )
}

/** Size of the frame after quarter turns (before straighten and crop). */
function frameSize(w: number, h: number, p: EditParams): [number, number] {
  return p.rotate90 % 2 ? [h, w] : [w, h]
}

/** Zoom needed so a W×H image rotated by `deg` still covers the whole W×H frame. */
export function straightenInscribedScale(w: number, h: number, deg: number): number {
  const t = (Math.abs(deg) * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  return Math.max((w * c + h * s) / w, (w * s + h * c) / h)
}

export function outputSize(srcW: number, srcH: number, p: EditParams): { w: number; h: number } {
  const [fw, fh] = frameSize(srcW, srcH, p)
  const c = p.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  return { w: Math.max(1, Math.round(fw * c.w)), h: Math.max(1, Math.round(fh * c.h)) }
}

type M3 = [number, number, number, number, number, number, number, number, number] // row-major

const mul = (a: M3, b: M3): M3 => {
  const r = new Array(9).fill(0) as M3
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]
  return r
}
const translate = (x: number, y: number): M3 => [1, 0, x, 0, 1, y, 0, 0, 1]
const scale = (x: number, y: number): M3 => [x, 0, 0, 0, y, 0, 0, 0, 1]
const rotate = (rad: number): M3 => [Math.cos(rad), -Math.sin(rad), 0, Math.sin(rad), Math.cos(rad), 0, 0, 0, 1]

/**
 * 3×3 matrix (column-major, for a GLSL mat3) mapping output UV (0..1, y down) to source UV.
 * Order applied to the photo: quarter turns → flips → straighten (with covering zoom) → crop.
 */
export function geometryMatrix(srcW: number, srcH: number, p: EditParams): Float32Array {
  const [fw, fh] = frameSize(srcW, srcH, p)
  const c = p.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  const theta = (p.straighten * Math.PI) / 180
  const s = straightenInscribedScale(fw, fh, p.straighten)

  // output uv → frame pixels
  let m: M3 = mul(scale(fw, fh), mul(translate(c.x, c.y), scale(c.w, c.h)))
  // frame pixels → pre-straighten pixels (undo zoom and rotation about the centre)
  m = mul(mul(translate(fw / 2, fh / 2), mul(scale(1 / s, 1 / s), mul(rotate(-theta), translate(-fw / 2, -fh / 2)))), m)
  // undo flips (in the turned frame)
  if (p.flipH) m = mul([-1, 0, fw, 0, 1, 0, 0, 0, 1], m)
  if (p.flipV) m = mul([1, 0, 0, 0, -1, fh, 0, 0, 1], m)
  // undo clockwise quarter turns: turned (rx, ry) → source (x, y)
  const unturn: Record<number, M3> = {
    0: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    1: [0, 1, 0, -1, 0, srcH, 0, 0, 1], // x = ry, y = H − rx
    2: [-1, 0, srcW, 0, -1, srcH, 0, 0, 1],
    3: [0, -1, srcW, 1, 0, 0, 0, 0, 1] // x = W − ry, y = rx
  }
  m = mul(scale(1 / srcW, 1 / srcH), mul(unturn[p.rotate90], m))
  // row-major → column-major
  return new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]])
}

/**
 * Turn the finished picture a quarter turn (1 = clockwise as seen, −1 = counter-clockwise), keeping the crop and
 * straighten on the same content. Quarter turns run before the flips, so with one flip the turn runs the other way.
 */
export function turnEdits(p: EditParams, dir: 1 | -1): EditParams {
  const d = p.flipH !== p.flipV ? -dir : dir
  const c = p.crop
  const crop = !c ? null : roundCrop(dir === 1 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w })
  return { ...p, rotate90: ((p.rotate90 + d + 4) % 4) as 0 | 1 | 2 | 3, crop }
}

/** Mirror the finished picture left-right, keeping the crop and straighten on the same content. */
export function mirrorEdits(p: EditParams): EditParams {
  const c = p.crop
  return { ...p, flipH: !p.flipH, straighten: p.straighten ? -p.straighten : 0, crop: c && roundCrop({ ...c, x: 1 - c.x - c.w }) }
}

/** Round away floating-point noise so repeated turns and mirrors never drift. */
const roundCrop = (c: CropRect): CropRect => {
  const r = (n: number): number => Math.round(n * 1e9) / 1e9
  return { x: r(c.x), y: r(c.y), w: r(c.w), h: r(c.h) }
}
