/** Non-destructive edit parameters and the geometry shared by the preview and the export. */

export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

/** Retouching is placed on the original photo: x and y are 0–1 of it, sizes are fractions of its long side. */
export interface Spot {
  x: number
  y: number
  r: number
  /** Copied from here. */
  sx: number
  sy: number
}
export interface Eye {
  x: number
  y: number
  r: number
}
/** A stroke of the lighten (amount > 0) or darken brush. */
export interface Stroke {
  pts: [number, number][]
  r: number
  amount: number
}
export interface Mark {
  type: 'arrow' | 'box' | 'text' | 'hide'
  x1: number
  y1: number
  x2: number
  y2: number
  text: string
  color: string
}

/** A built-in effect or an AI style, blended with the photo by strength (0–100). `ref`: the picture whose look "your own style" copies. */
export interface StyleEdit {
  id: string
  strength: number
  ref?: string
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
  whites: number
  blacks: number
  clarity: number
  sharpness: number
  noise: number
  vignette: number
  rotate90: 0 | 1 | 2 | 3
  straighten: number
  /** Perspective: leaning buildings (vertical) and walls seen from the side (horizontal). */
  perspV: number
  perspH: number
  flipH: boolean
  flipV: boolean
  crop: CropRect | null
  preset: string | null
  spots: Spot[]
  eyes: Eye[]
  strokes: Stroke[]
  marks: Mark[]
  style: StyleEdit | null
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
  whites: 0,
  blacks: 0,
  clarity: 0,
  sharpness: 0,
  noise: 0,
  vignette: 0,
  rotate90: 0,
  straighten: 0,
  perspV: 0,
  perspH: 0,
  flipH: false,
  flipV: false,
  crop: null,
  preset: null,
  spots: [],
  eyes: [],
  strokes: [],
  marks: [],
  style: null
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
  whites: [-100, 100],
  blacks: [-100, 100],
  clarity: [-100, 100],
  sharpness: [0, 100],
  noise: [0, 100],
  vignette: [-100, 100],
  straighten: [-45, 45],
  perspV: [-100, 100],
  perspH: [-100, 100]
} as const

export type Adjustment = keyof typeof RANGES

/** Light, colour and detail: what Auto, presets and pasted edits change. Never the crop, rotation, straightening or retouching. */
type Geometry = 'straighten' | 'perspV' | 'perspH'
export const LOOK = (Object.keys(RANGES) as Adjustment[]).filter((k) => !['straighten', 'perspV', 'perspH'].includes(k)) as Exclude<Adjustment, Geometry>[]
/** Light, colour and detail; and the style, when the look was taken from a photo that had one. */
export type Look = Record<(typeof LOOK)[number], number> & { style?: StyleEdit | null }

export const lookOf = (p: EditParams): Look => ({ ...(Object.fromEntries(LOOK.map((k) => [k, p[k]])) as Record<(typeof LOOK)[number], number>), ...(p.style ? { style: { ...p.style } } : {}) })
/** These edits with another look; every adjustment the look doesn't mention is reset. A look without a style keeps the photo's. */
export const withLook = (p: EditParams, look: Partial<Look>, preset: string | null = null): EditParams => ({
  ...p,
  ...(Object.fromEntries(LOOK.map((k) => [k, look[k] ?? 0])) as Record<(typeof LOOK)[number], number>),
  ...(look.style ? { style: { ...look.style } } : {}),
  preset
})
const sameStyle = (a?: StyleEdit | null, b?: StyleEdit | null): boolean => (a?.id ?? null) === (b?.id ?? null) && (a?.strength ?? 0) === (b?.strength ?? 0) && (a?.ref ?? null) === (b?.ref ?? null)
export const sameLook = (a: Partial<Look>, b: Partial<Look>): boolean => LOOK.every((k) => (a[k] ?? 0) === (b[k] ?? 0)) && sameStyle(a.style, b.style)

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

const unit = (v: unknown): number => Math.round(clamp(num(v), -0.5, 1.5) * 1e5) / 1e5
const size = (v: unknown): number => clamp(num(v), 0.001, 0.25)
/** At most `max` objects of a list, each cleaned; anything else is dropped. */
function list<T>(x: unknown, max: number, clean: (o: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(x)) return []
  return x
    .filter((o) => o && typeof o === 'object')
    .slice(0, max)
    .map((o) => clean(o as Record<string, unknown>))
    .filter((o) => o != null)
}
const MARKS: Mark['type'][] = ['arrow', 'box', 'text', 'hide']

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
  p.spots = list(o.spots, 100, (s) => ({ x: unit(s.x), y: unit(s.y), r: size(s.r), sx: unit(s.sx), sy: unit(s.sy) }))
  p.eyes = list(o.eyes, 50, (e) => ({ x: unit(e.x), y: unit(e.y), r: size(e.r) }))
  p.strokes = list(o.strokes, 300, (s) => {
    const pts = (Array.isArray(s.pts) ? s.pts : []).filter((q): q is [number, number] => Array.isArray(q) && q.length >= 2).slice(0, 3000)
    return pts.length ? { pts: pts.map((q) => [unit(q[0]), unit(q[1])] as [number, number]), r: size(s.r), amount: clamp(num(s.amount), -1, 1) } : null
  })
  p.marks = list(o.marks, 100, (m) => {
    const type = MARKS.find((t) => t === m.type)
    const text = typeof m.text === 'string' ? m.text.slice(0, 300) : ''
    if (!type || (type === 'text' && !text.trim())) return null
    const color = typeof m.color === 'string' && /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#ff3b30'
    return { type, x1: unit(m.x1), y1: unit(m.y1), x2: unit(m.x2), y2: unit(m.y2), text, color }
  })
  p.preset = typeof o.preset === 'string' && o.preset in PRESETS ? o.preset : null
  p.style = normalizeStyle(o.style)
  return p
}

/** Unknown ids are kept (a model deleted, or from a newer picx), so downloading it again brings the photo back as it was. */
export function normalizeStyle(x: unknown): StyleEdit | null {
  if (!x || typeof x !== 'object') return null
  const s = x as Record<string, unknown>
  if (typeof s.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(s.id)) return null
  const strength = typeof s.strength === 'number' && Number.isFinite(s.strength) ? Math.round(clamp(s.strength, 0, 100)) : 100
  return { id: s.id, strength, ...(typeof s.ref === 'string' && /^[0-9a-f]{16}$/.test(s.ref) ? { ref: s.ref } : {}) }
}

const fullCrop = (c: CropRect | null): boolean => !c || (c.x <= 0 && c.y <= 0 && c.w >= 1 && c.h >= 1)

export function isIdentity(p: EditParams): boolean {
  return (
    (Object.keys(RANGES) as Adjustment[]).every((k) => p[k] === 0) &&
    p.rotate90 === 0 &&
    !p.flipH &&
    !p.flipV &&
    fullCrop(p.crop) &&
    !p.spots.length &&
    !p.eyes.length &&
    !p.strokes.length &&
    !p.marks.length &&
    !p.style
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

/** How much the perspective sliders lean the picture at their ends. */
const PERSPECTIVE = 0.35

/**
 * 3×3 matrix (column-major, for a GLSL mat3) mapping output UV (0..1, y down) to source UV.
 * Order applied to the photo: quarter turns → flips → straighten (with covering zoom) → perspective (likewise) → crop.
 * With perspective the result is homogeneous: divide by its third part.
 */
export function geometryMatrix(srcW: number, srcH: number, p: EditParams): Float32Array {
  const [fw, fh] = frameSize(srcW, srcH, p)
  const c = p.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  const theta = (p.straighten * Math.PI) / 180
  const s = straightenInscribedScale(fw, fh, p.straighten)

  // output uv → frame pixels
  let m: M3 = mul(scale(fw, fh), mul(translate(c.x, c.y), scale(c.w, c.h)))
  // undo the perspective, zoomed so no part of the frame falls outside the photo
  if (p.perspV || p.perspH) {
    const kv = (p.perspV / 100) * PERSPECTIVE
    const kh = (p.perspH / 100) * PERSPECTIVE
    const z = 1 - Math.abs(kv) - Math.abs(kh)
    const toUnit = mul(scale(2 / fw, 2 / fh), translate(-fw / 2, -fh / 2))
    const back = mul(translate(fw / 2, fh / 2), scale(fw / 2, fh / 2))
    m = mul(back, mul([z, 0, 0, 0, z, 0, kh, kv, 1], mul(toUnit, m)))
  }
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
  const persp = dir === 1 ? { perspH: -p.perspV, perspV: p.perspH } : { perspH: p.perspV, perspV: -p.perspH }
  return { ...p, rotate90: ((p.rotate90 + d + 4) % 4) as 0 | 1 | 2 | 3, crop, perspH: persp.perspH || 0, perspV: persp.perspV || 0 }
}

/** Mirror the finished picture left-right, keeping the crop and straighten on the same content. */
export function mirrorEdits(p: EditParams): EditParams {
  const c = p.crop
  return { ...p, flipH: !p.flipH, straighten: p.straighten ? -p.straighten : 0, perspH: p.perspH ? -p.perspH : 0, crop: c && roundCrop({ ...c, x: 1 - c.x - c.w }) }
}

/** Round away floating-point noise so repeated turns and mirrors never drift. */
const roundCrop = (c: CropRect): CropRect => {
  const r = (n: number): number => Math.round(n * 1e9) / 1e9
  return { x: r(c.x), y: r(c.y), w: r(c.w), h: r(c.h) }
}

/** Point on the finished picture (0–1) → on the original photo (0–1). */
export function outputToSource(srcW: number, srcH: number, p: EditParams, x: number, y: number): [number, number] {
  const m = geometryMatrix(srcW, srcH, p)
  const z = m[2] * x + m[5] * y + m[8]
  return [(m[0] * x + m[3] * y + m[6]) / z, (m[1] * x + m[4] * y + m[7]) / z]
}

/** Point on the original photo (0–1) → on the finished picture (0–1, or outside when cropped away). */
export function sourceToOutput(srcW: number, srcH: number, p: EditParams, x: number, y: number): [number, number] {
  const [a, d, g, b, e, h, c, f, i] = geometryMatrix(srcW, srcH, p) // column-major
  const A = e * i - f * h
  const B = f * g - d * i
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  const inv = [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det)
  const z = inv[6] * x + inv[7] * y + inv[8]
  return [(inv[0] * x + inv[1] * y + inv[2]) / z, (inv[3] * x + inv[4] * y + inv[5]) / z]
}
