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
  type: 'arrow' | 'box' | 'text' | 'hide' | 'draw'
  x1: number
  y1: number
  x2: number
  y2: number
  text: string
  color: string
  /** A freehand line ('draw'): its points, and its width as a fraction of the photo's long side. */
  pts?: Point[]
  size?: number
}

export type Point = [number, number]
/** Points 0–1, sorted by x, from (0, y) to (1, y). */
export interface Curves {
  rgb: Point[]
  r: Point[]
  g: Point[]
  b: Point[]
}
export const IDENTITY_CURVE: Point[] = [
  [0, 0],
  [1, 1]
]
export const HUES = [
  'red',
  'orange',
  'yellow',
  'green',
  'aqua',
  'blue',
  'purple',
  'magenta'
] as const
export type Hue = (typeof HUES)[number]
export type HueShift = { h: number; s: number; l: number }
export const AREA_ADJUST = [
  'exposure',
  'contrast',
  'highlights',
  'shadows',
  'temperature',
  'tint',
  'saturation',
  'clarity',
  'smooth'
] as const
/** Area adjustments' ranges, where they differ from the photo's own (RANGES). */
export const AREA_RANGES: Record<AreaAdjust, readonly [number, number]> = {
  exposure: [-3, 3],
  contrast: [-100, 100],
  highlights: [-100, 100],
  shadows: [-100, 100],
  temperature: [-100, 100],
  tint: [-100, 100],
  saturation: [-100, 100],
  clarity: [-100, 100],
  /** Soften skin: smooth fine detail, keep edges (eyes, mouth). */
  smooth: [0, 100]
}
export type AreaAdjust = (typeof AREA_ADJUST)[number]
/** A part of the photo with its own adjustments. Coordinates are 0–1 of the original photo, like retouching. */
export interface Area {
  id: string
  name: string
  kind: 'gradient' | 'radial' | 'brush' | 'ai' | 'depth'
  hidden: boolean
  invert: boolean
  /** From (x1, y1), fully in, to (x2, y2), fully out. */
  gradient?: { x1: number; y1: number; x2: number; y2: number }
  /** An ellipse: centre, radii (fractions of the long side), angle in degrees, feather 0–1. */
  radial?: { cx: number; cy: number; rx: number; ry: number; angle: number; feather: number }
  /**
   * An area found by an AI model: which model, and which of its parts (sky, hair, …). Tap to select instead has the
   * points clicked (photo 0–1; `on` false takes away) and which of the model's three candidates, smallest first
   * (null: the model's best guess); its parts are [].
   */
  ai?: { model: string; parts: string[]; points?: TapPoint[]; pick?: 0 | 1 | 2 | null }
  /** A depth area: how far away, 0 nearest to 1 farthest, with a soft edge (0–0.5). */
  depth?: { from: number; to: number; feather: number }
  strokes: { add: Stroke[]; remove: Stroke[] }
  adjust: Partial<Record<AreaAdjust, number>>
  /** Recolour: move the area's colour toward this one, keeping its light and shade; strength 0–100. */
  color?: { hex: string; strength: number }
  /** Blur the area (backgrounds), 0–100. */
  blur?: number
  /** Replace the area with a colour, make it transparent, or show another library photo there (a sky). */
  replace?: { color: string } | { photo: number } | null
}
/** A click of Tap to select, on the original photo (0–1); `on` false takes that place away. */
export interface TapPoint {
  x: number
  y: number
  on: boolean
}
/** Tap to select's clicks as they are named in a URL: `x~y~1_x~y~0` (photo 0–1; 1 adds, 0 takes away). */
export const pointsSpec = (points: TapPoint[]): string =>
  points.map((p) => `${+p.x.toFixed(5)}~${+p.y.toFixed(5)}~${p.on ? 1 : 0}`).join('_')
/** Lens blur: how much (0–100), and the distance kept sharp (0 nearest to 1 farthest). */
export interface LensBlur {
  amount: number
  focus: number
}
/** Something brushed over, to be filled in from its surroundings by an AI model. */
export interface Erasure {
  id: string
  strokes: Stroke[]
}
/** A face found on a photo, upright as shown: its box (x, y, width, height) and five points (the face's right eye, left
 * eye, nose, right and left mouth corners), all 0–1 of the photo. */
export interface FaceSpot {
  box: [number, number, number, number]
  points: Point[]
}
/** An emoji or a piece of picx art on the photo: centre in 0–1 of the original photo, width as a fraction of its long side. */
export interface Sticker {
  kind: 'emoji' | 'art'
  id: string
  x: number
  y: number
  size: number
  angle: number
  flip: boolean
}
export const MAX_AREAS = 8
/** Clicks of one Tap to select area (the model takes at most 6). */
export const MAX_TAPS = 6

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
  colorize: number
  /** −100 clears haze, +100 adds fog; strongest far away (needs the depth model). */
  haze: number
  /** Fix camera shake with an AI model, this strong. */
  deblur: number
  /** Restore faces with an AI model, this strong. */
  restore: number
  lensBlur: LensBlur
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
  curves: Curves
  hsl: Record<Hue, HueShift>
  grain: { amount: number; size: number }
  /** Width as a percentage of the finished picture's long side, added around it. */
  border: { width: number; color: string }
  areas: Area[]
  stickers: Sticker[]
  erasures: Erasure[]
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
  colorize: 0,
  haze: 0,
  deblur: 0,
  restore: 0,
  lensBlur: { amount: 0, focus: 0 },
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
  style: null,
  curves: { rgb: IDENTITY_CURVE, r: IDENTITY_CURVE, g: IDENTITY_CURVE, b: IDENTITY_CURVE },
  hsl: Object.fromEntries(HUES.map((h) => [h, { h: 0, s: 0, l: 0 }])) as Record<Hue, HueShift>,
  grain: { amount: 0, size: 25 },
  border: { width: 0, color: '#ffffff' },
  areas: [],
  stickers: [],
  erasures: []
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
  /** Colour a black-and-white photo with an AI model, this strong. */
  colorize: [0, 100],
  haze: [-100, 100],
  /** Fix camera shake with an AI model, this strong. */
  deblur: [0, 100],
  /** Restore faces with an AI model, this strong. */
  restore: [0, 100],
  straighten: [-45, 45],
  perspV: [-100, 100],
  perspH: [-100, 100]
} as const

export type Adjustment = keyof typeof RANGES

/** Light, colour and detail: what Auto, presets and pasted edits change. Never the crop, rotation, straightening or retouching. */
type Geometry = 'straighten' | 'perspV' | 'perspH'
export const LOOK = (Object.keys(RANGES) as Adjustment[]).filter(
  (k) => !['straighten', 'perspV', 'perspH'].includes(k)
) as Exclude<Adjustment, Geometry>[]
/** Light, colour and detail; and the style, when the look was taken from a photo that had one. */
export type Look = Record<(typeof LOOK)[number], number> & {
  style?: StyleEdit | null
  curves?: Curves
  hsl?: Record<Hue, HueShift>
  grain?: { amount: number; size: number }
}

export const lookOf = (p: EditParams): Look => ({
  curves: p.curves,
  hsl: p.hsl,
  grain: p.grain,
  ...(Object.fromEntries(LOOK.map((k) => [k, p[k]])) as Record<(typeof LOOK)[number], number>),
  ...(p.style ? { style: { ...p.style } } : {})
})
/** These edits with another look; every adjustment the look doesn't mention is reset. A look without a style keeps the photo's. */
export const withLook = (
  p: EditParams,
  look: Partial<Look>,
  preset: string | null = null
): EditParams => ({
  ...p,
  ...(Object.fromEntries(LOOK.map((k) => [k, look[k] ?? 0])) as Record<
    (typeof LOOK)[number],
    number
  >),
  ...(look.style ? { style: { ...look.style } } : {}),
  curves: look.curves ?? DEFAULT_EDITS.curves,
  hsl: look.hsl ?? DEFAULT_EDITS.hsl,
  grain: look.grain ?? DEFAULT_EDITS.grain,
  preset
})
const sameStyle = (a?: StyleEdit | null, b?: StyleEdit | null): boolean =>
  (a?.id ?? null) === (b?.id ?? null) &&
  (a?.strength ?? 0) === (b?.strength ?? 0) &&
  (a?.ref ?? null) === (b?.ref ?? null)
const json = (x: unknown): string => JSON.stringify(x)
export const sameLook = (a: Partial<Look>, b: Partial<Look>): boolean =>
  LOOK.every((k) => (a[k] ?? 0) === (b[k] ?? 0)) &&
  sameStyle(a.style, b.style) &&
  json(a.curves ?? DEFAULT_EDITS.curves) === json(b.curves ?? DEFAULT_EDITS.curves) &&
  json(a.hsl ?? DEFAULT_EDITS.hsl) === json(b.hsl ?? DEFAULT_EDITS.hsl) &&
  json(a.grain ?? DEFAULT_EDITS.grain) === json(b.grain ?? DEFAULT_EDITS.grain)

export const PRESETS: Record<string, Partial<EditParams>> = {
  vivid: { contrast: 20, vibrance: 35, saturation: 10 },
  warm: { temperature: 30, tint: 5, vibrance: 10 },
  cool: { temperature: -30, vibrance: 10 },
  mono: { saturation: -100, contrast: 15 },
  fade: { contrast: -25, shadows: 25, saturation: -20 },
  punch: { contrast: 35, highlights: -20, shadows: 20, vibrance: 20 },
  // Film looks: curves, colour by hue and grain, so they copy and paste like any look.
  filmWarm: {
    temperature: 18,
    saturation: -12,
    curves: {
      ...DEFAULT_EDITS.curves,
      rgb: [
        [0, 0.07],
        [0.25, 0.24],
        [0.75, 0.8],
        [1, 0.95]
      ],
      b: [
        [0, 0.06],
        [1, 0.94]
      ]
    },
    hsl: { ...DEFAULT_EDITS.hsl, green: { h: -15, s: -25, l: 0 }, orange: { h: 0, s: 8, l: 5 } },
    grain: { amount: 22, size: 30 }
  },
  filmCool: {
    temperature: -12,
    tint: -6,
    curves: {
      ...DEFAULT_EDITS.curves,
      rgb: [
        [0, 0.06],
        [0.3, 0.28],
        [0.7, 0.74],
        [1, 0.96]
      ],
      g: [
        [0, 0.04],
        [1, 1]
      ]
    },
    hsl: { ...DEFAULT_EDITS.hsl, red: { h: 0, s: -20, l: 0 }, blue: { h: -8, s: 10, l: 0 } },
    grain: { amount: 22, size: 30 }
  },
  faded: {
    contrast: -15,
    saturation: -25,
    curves: {
      ...DEFAULT_EDITS.curves,
      rgb: [
        [0, 0.13],
        [0.5, 0.52],
        [1, 0.9]
      ]
    }
  },
  bwFilm: {
    saturation: -100,
    contrast: 12,
    curves: {
      ...DEFAULT_EDITS.curves,
      rgb: [
        [0, 0.05],
        [0.25, 0.2],
        [0.75, 0.82],
        [1, 0.97]
      ]
    },
    grain: { amount: 35, size: 35 }
  },
  bwContrast: {
    saturation: -100,
    contrast: 40,
    curves: {
      ...DEFAULT_EDITS.curves,
      rgb: [
        [0, 0],
        [0.25, 0.14],
        [0.75, 0.88],
        [1, 1]
      ]
    }
  }
}

export const PRESET_LABELS: Record<string, string> = {
  vivid: 'Vivid',
  warm: 'Warm',
  cool: 'Cool',
  mono: 'Mono',
  fade: 'Fade',
  punch: 'Punch',
  filmWarm: 'Warm film',
  filmCool: 'Cool film',
  faded: 'Faded',
  bwFilm: 'B&W film',
  bwContrast: 'B&W contrast'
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
const MARKS: Mark['type'][] = ['arrow', 'box', 'text', 'hide', 'draw']
const HEX = /^#[0-9a-f]{6}$/i
const pointsOf = (x: unknown, max: number): Point[] =>
  (Array.isArray(x) ? x : [])
    .filter(
      (q): q is [number, number] =>
        Array.isArray(q) && q.length >= 2 && typeof q[0] === 'number' && typeof q[1] === 'number'
    )
    .slice(0, max)
    .map((q) => [unit(q[0]), unit(q[1])] as Point)

function normalizeCurve(x: unknown): Point[] {
  const pts = (Array.isArray(x) ? x : [])
    .filter(
      (q): q is [number, number] =>
        Array.isArray(q) && q.length >= 2 && Number.isFinite(q[0]) && Number.isFinite(q[1])
    )
    .filter((q) => q[0] >= 0 && q[0] <= 1)
    .map((q) => [q[0], clamp(q[1], 0, 1)] as Point)
    .sort((a, b) => a[0] - b[0])
    .filter((q, i, all) => i === 0 || q[0] > all[i - 1][0])
    .slice(0, 16)
  if (pts.length < 2 || pts[0][0] !== 0 || pts[pts.length - 1][0] !== 1) return IDENTITY_CURVE
  return pts
}

const strokeList = (x: unknown, max: number): Stroke[] =>
  list(x, max, (s) => {
    const pts = pointsOf(s.pts, 3000)
    return pts.length ? { pts, r: size(s.r), amount: clamp(num(s.amount), -1, 1) } : null
  })

const PART = /^[a-z0-9-]{1,30}$/

function normalizeArea(a: Record<string, unknown>): Area | null {
  const kind = (['gradient', 'radial', 'brush', 'ai', 'depth'] as const).find((k) => k === a.kind)
  if (!kind || typeof a.id !== 'string' || !/^[\w-]{1,40}$/.test(a.id)) return null
  const aiOf = (x: unknown): Area['ai'] | null => {
    const v = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    if (typeof v.model !== 'string' || !/^[a-z0-9-]{1,40}$/.test(v.model)) return null
    const parts = [
      ...new Set(
        (Array.isArray(v.parts) ? v.parts : []).filter(
          (q): q is string => typeof q === 'string' && PART.test(q)
        )
      )
    ].slice(0, 4)
    const points = list(v.points, MAX_TAPS, (q) =>
      typeof q.x === 'number' && typeof q.y === 'number'
        ? { x: clamp(unit(q.x), 0, 1), y: clamp(unit(q.y), 0, 1), on: q.on !== false }
        : null
    )
    if (points.length) {
      const pick = v.pick === 0 || v.pick === 1 || v.pick === 2 ? v.pick : null
      return { model: v.model, parts: [], points, pick }
    }
    return parts.length ? { model: v.model, parts } : null
  }
  const ai = kind === 'ai' ? aiOf(a.ai) : null
  if (kind === 'ai' && !ai) return null
  const o = (x: unknown): Record<string, unknown> =>
    x && typeof x === 'object' ? (x as Record<string, unknown>) : {}
  const g = o(a.gradient)
  const r = o(a.radial)
  const d = o(a.depth)
  const adjust: Partial<Record<AreaAdjust, number>> = {}
  for (const k of AREA_ADJUST) {
    const v = o(a.adjust)[k]
    if (typeof v === 'number' && Number.isFinite(v) && v !== 0)
      adjust[k] = clamp(v, AREA_RANGES[k][0], AREA_RANGES[k][1])
  }
  const strokes = o(a.strokes)
  return {
    id: a.id,
    name: typeof a.name === 'string' && a.name.trim() ? a.name.slice(0, 60) : 'Area',
    kind,
    hidden: !!a.hidden,
    invert: !!a.invert,
    ...(kind === 'gradient'
      ? {
          gradient: {
            x1: unit(g.x1 ?? 0.5),
            y1: unit(g.y1 ?? 0),
            x2: unit(g.x2 ?? 0.5),
            y2: unit(g.y2 ?? 0.5)
          }
        }
      : {}),
    ...(kind === 'radial'
      ? {
          radial: {
            cx: unit(r.cx ?? 0.5),
            cy: unit(r.cy ?? 0.5),
            rx: clamp(num(r.rx ?? 0.25), 0.005, 2),
            ry: clamp(num(r.ry ?? 0.25), 0.005, 2),
            angle: clamp(num(r.angle), -180, 180),
            feather: clamp(num(r.feather ?? 0.5), 0, 1)
          }
        }
      : {}),
    ...(ai ? { ai } : {}),
    ...(kind === 'depth'
      ? {
          depth: {
            from: clamp(num(d.from), 0, 1),
            to: clamp(d.to === undefined ? 1 : num(d.to), 0, 1),
            feather: clamp(d.feather === undefined ? 0.1 : num(d.feather), 0, 0.5)
          }
        }
      : {}),
    strokes: { add: strokeList(strokes.add, 300), remove: strokeList(strokes.remove, 300) },
    adjust,
    ...areaLooks(a)
  }
}

/** An area's recolour, blur and replacement, when set and valid. */
function areaLooks(a: Record<string, unknown>): Pick<Area, 'color' | 'blur' | 'replace'> {
  const out: Pick<Area, 'color' | 'blur' | 'replace'> = {}
  const c = a.color as Record<string, unknown> | undefined
  if (c && typeof c === 'object' && typeof c.hex === 'string' && HEX.test(c.hex)) {
    const strength = clamp(num(c.strength), 0, 100)
    if (strength > 0) out.color = { hex: c.hex.toLowerCase(), strength }
  }
  if (typeof a.blur === 'number' && Number.isFinite(a.blur) && a.blur > 0)
    out.blur = clamp(a.blur, 0, 100)
  const r = a.replace as Record<string, unknown> | undefined
  if (
    r &&
    typeof r === 'object' &&
    typeof r.color === 'string' &&
    (r.color === 'transparent' || HEX.test(r.color))
  )
    out.replace = { color: r.color.toLowerCase() }
  else if (r && typeof r === 'object' && Number.isInteger(r.photo) && (r.photo as number) > 0)
    out.replace = { photo: r.photo as number }
  return out
}

/** Validate anything (stored JSON, IPC input) into a complete EditParams. */
export function normalizeEdits(x: unknown): EditParams {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const p: EditParams = { ...DEFAULT_EDITS }
  for (const k of Object.keys(RANGES) as Adjustment[]) {
    const [lo, hi] = RANGES[k]
    p[k] = clamp(num(o[k]), lo, hi)
  }
  p.rotate90 = clamp(Math.round(num(o.rotate90)), 0, 3) as 0 | 1 | 2 | 3
  p.flipH = !!o.flipH
  p.flipV = !!o.flipV
  p.crop = normalizeCrop(o.crop)
  p.spots = list(o.spots, 100, (s) => ({
    x: unit(s.x),
    y: unit(s.y),
    r: size(s.r),
    sx: unit(s.sx),
    sy: unit(s.sy)
  }))
  p.eyes = list(o.eyes, 50, (e) => ({ x: unit(e.x), y: unit(e.y), r: size(e.r) }))
  p.strokes = list(o.strokes, 300, (s) => {
    const pts = (Array.isArray(s.pts) ? s.pts : [])
      .filter((q): q is [number, number] => Array.isArray(q) && q.length >= 2)
      .slice(0, 3000)
    return pts.length
      ? {
          pts: pts.map((q) => [unit(q[0]), unit(q[1])] as [number, number]),
          r: size(s.r),
          amount: clamp(num(s.amount), -1, 1)
        }
      : null
  })
  p.marks = list(o.marks, 100, (m) => {
    const type = MARKS.find((t) => t === m.type)
    const text = typeof m.text === 'string' ? m.text.slice(0, 300) : ''
    if (!type || (type === 'text' && !text.trim())) return null
    const color = typeof m.color === 'string' && HEX.test(m.color) ? m.color : '#ff3b30'
    if (type === 'draw') {
      const pts = pointsOf(m.pts, 3000)
      if (!pts.length) return null
      return {
        type,
        x1: unit(m.x1),
        y1: unit(m.y1),
        x2: unit(m.x2),
        y2: unit(m.y2),
        text: '',
        color,
        pts,
        size: size(m.size)
      }
    }
    return { type, x1: unit(m.x1), y1: unit(m.y1), x2: unit(m.x2), y2: unit(m.y2), text, color }
  })
  const c = (o.curves && typeof o.curves === 'object' ? o.curves : {}) as Record<string, unknown>
  p.curves = {
    rgb: normalizeCurve(c.rgb),
    r: normalizeCurve(c.r),
    g: normalizeCurve(c.g),
    b: normalizeCurve(c.b)
  }
  const h = (o.hsl && typeof o.hsl === 'object' ? o.hsl : {}) as Record<
    string,
    Record<string, unknown> | undefined
  >
  p.hsl = Object.fromEntries(
    HUES.map((k) => [
      k,
      {
        h: clamp(num(h[k]?.h), -100, 100),
        s: clamp(num(h[k]?.s), -100, 100),
        l: clamp(num(h[k]?.l), -100, 100)
      }
    ])
  ) as Record<Hue, HueShift>
  const gr = (o.grain && typeof o.grain === 'object' ? o.grain : {}) as Record<string, unknown>
  p.grain = {
    amount: clamp(num(gr.amount), 0, 100),
    size: clamp(gr.size === undefined ? 25 : num(gr.size), 0, 100)
  }
  const b = (o.border && typeof o.border === 'object' ? o.border : {}) as Record<string, unknown>
  p.border = {
    width: clamp(num(b.width), 0, 20),
    color: typeof b.color === 'string' && HEX.test(b.color) ? b.color : '#ffffff'
  }
  p.areas = list(o.areas, 100, normalizeArea).slice(0, MAX_AREAS)
  p.erasures = list(o.erasures, 200, (e) => {
    if (typeof e.id !== 'string' || !/^[\w-]{1,40}$/.test(e.id)) return null
    const strokes = strokeList(e.strokes, 50)
    return strokes.length ? { id: e.id, strokes } : null
  }).slice(0, 50)
  p.stickers = list(o.stickers, 100, (t) => {
    const kind = t.kind === 'emoji' || t.kind === 'art' ? t.kind : null
    if (!kind || typeof t.id !== 'string' || !t.id || t.id.length > 40) return null
    return {
      kind,
      id: t.id,
      x: unit(t.x),
      y: unit(t.y),
      size: clamp(num(t.size), 0.01, 2),
      angle: clamp(num(t.angle), -360, 360),
      flip: !!t.flip
    }
  })
  p.preset = typeof o.preset === 'string' && o.preset in PRESETS ? o.preset : null
  p.style = normalizeStyle(o.style)
  const lb = (o.lensBlur && typeof o.lensBlur === 'object' ? o.lensBlur : {}) as Record<
    string,
    unknown
  >
  p.lensBlur = { amount: clamp(num(lb.amount), 0, 100), focus: clamp(num(lb.focus), 0, 1) }
  return p
}

/** Unknown ids are kept (a model deleted, or from a newer picx), so downloading it again brings the photo back as it was. */
export function normalizeStyle(x: unknown): StyleEdit | null {
  if (!x || typeof x !== 'object') return null
  const s = x as Record<string, unknown>
  if (typeof s.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(s.id)) return null
  const strength =
    typeof s.strength === 'number' && Number.isFinite(s.strength)
      ? Math.round(clamp(s.strength, 0, 100))
      : 100
  return {
    id: s.id,
    strength,
    ...(typeof s.ref === 'string' && /^[0-9a-f]{16}$/.test(s.ref) ? { ref: s.ref } : {})
  }
}

const fullCrop = (c: CropRect | null): boolean =>
  !c || (c.x <= 0 && c.y <= 0 && c.w >= 1 && c.h >= 1)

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
    !p.style &&
    sameLook(lookOf(p), lookOf(DEFAULT_EDITS)) &&
    p.border.width === 0 &&
    !p.areas.length &&
    !p.stickers.length &&
    !p.erasures.length &&
    p.lensBlur.amount === 0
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
  const { w, h } = photoSize(srcW, srcH, p)
  const b = borderPx(w, h, p)
  return { w: w + 2 * b, h: h + 2 * b }
}

/** The photo's part of the finished picture, without the border. */
export function photoSize(srcW: number, srcH: number, p: EditParams): { w: number; h: number } {
  const [fw, fh] = frameSize(srcW, srcH, p)
  const c = p.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  return { w: Math.max(1, Math.round(fw * c.w)), h: Math.max(1, Math.round(fh * c.h)) }
}

/** The border's width on a finished picture drawn outW × outH pixels. */
export function borderInset(
  srcW: number,
  srcH: number,
  p: EditParams,
  outW: number,
  outH: number
): number {
  if (!p.border?.width) return 0
  const ps = photoSize(srcW, srcH, p)
  const b = borderPx(ps.w, ps.h, p)
  return Math.round((b * Math.max(outW, outH)) / Math.max(ps.w + 2 * b, ps.h + 2 * b))
}

/** The border's width in pixels, for a photo part of w × h. */
export const borderPx = (w: number, h: number, p: EditParams): number =>
  Math.round(((p.border?.width ?? 0) / 100) * Math.max(w, h))

/** 256 output levels for a curve: a smooth line through its points that never turns back (monotone cubic). */
export function curveLut(points: Point[]): Uint8Array {
  const pts = points.length >= 2 ? points : IDENTITY_CURVE
  const n = pts.length
  const dx = pts.slice(1).map((q, i) => q[0] - pts[i][0])
  const slope = pts.slice(1).map((q, i) => (q[1] - pts[i][1]) / (dx[i] || 1e-9))
  const m = pts.map((_, i) =>
    i === 0
      ? slope[0]
      : i === n - 1
        ? slope[n - 2]
        : slope[i - 1] * slope[i] <= 0
          ? 0
          : (slope[i - 1] + slope[i]) / 2
  )
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = m[i + 1] = 0
      continue
    }
    const a = m[i] / slope[i]
    const b = m[i + 1] / slope[i]
    const t = a * a + b * b
    if (t > 9) {
      const k = 3 / Math.sqrt(t)
      m[i] = k * a * slope[i]
      m[i + 1] = k * b * slope[i]
    }
  }
  const out = new Uint8Array(256)
  let seg = 0
  for (let v = 0; v < 256; v++) {
    const x = v / 255
    while (seg < n - 2 && x > pts[seg + 1][0]) seg++
    const [x0, y0] = pts[seg]
    const [x1, y1] = pts[seg + 1]
    const hh = x1 - x0 || 1e-9
    const t = Math.min(1, Math.max(0, (x - x0) / hh))
    const t2 = t * t
    const t3 = t2 * t
    const y =
      (2 * t3 - 3 * t2 + 1) * y0 +
      (t3 - 2 * t2 + t) * hh * m[seg] +
      (-2 * t3 + 3 * t2) * y1 +
      (t3 - t2) * hh * m[seg + 1]
    out[v] = Math.round(Math.min(1, Math.max(0, y)) * 255)
  }
  return out
}

type M3 = [number, number, number, number, number, number, number, number, number] // row-major

const mul = (a: M3, b: M3): M3 => {
  const r = new Array(9).fill(0) as M3
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]
  return r
}
const translate = (x: number, y: number): M3 => [1, 0, x, 0, 1, y, 0, 0, 1]
const scale = (x: number, y: number): M3 => [x, 0, 0, 0, y, 0, 0, 0, 1]
const rotate = (rad: number): M3 => [
  Math.cos(rad),
  -Math.sin(rad),
  0,
  Math.sin(rad),
  Math.cos(rad),
  0,
  0,
  0,
  1
]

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
  m = mul(
    mul(
      translate(fw / 2, fh / 2),
      mul(scale(1 / s, 1 / s), mul(rotate(-theta), translate(-fw / 2, -fh / 2)))
    ),
    m
  )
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
  const crop = !c
    ? null
    : roundCrop(
        dir === 1
          ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w }
          : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w }
      )
  const persp =
    dir === 1 ? { perspH: -p.perspV, perspV: p.perspH } : { perspH: p.perspV, perspV: -p.perspH }
  return {
    ...p,
    rotate90: ((p.rotate90 + d + 4) % 4) as 0 | 1 | 2 | 3,
    crop,
    perspH: persp.perspH || 0,
    perspV: persp.perspV || 0
  }
}

/** Mirror the finished picture left-right, keeping the crop and straighten on the same content. */
export function mirrorEdits(p: EditParams): EditParams {
  const c = p.crop
  return {
    ...p,
    flipH: !p.flipH,
    straighten: p.straighten ? -p.straighten : 0,
    perspH: p.perspH ? -p.perspH : 0,
    crop: c && roundCrop({ ...c, x: 1 - c.x - c.w })
  }
}

/** The same edits flipped top to bottom (as seen): the crop, straighten and vertical perspective follow. */
export function flipVEdits(p: EditParams): EditParams {
  const c = p.crop
  return {
    ...p,
    flipV: !p.flipV,
    straighten: p.straighten ? -p.straighten : 0,
    perspV: p.perspV ? -p.perspV : 0,
    crop: c && roundCrop({ ...c, y: 1 - c.y - c.h })
  }
}

/** Round away floating-point noise so repeated turns and mirrors never drift. */
const roundCrop = (c: CropRect): CropRect => {
  const r = (n: number): number => Math.round(n * 1e9) / 1e9
  return { x: r(c.x), y: r(c.y), w: r(c.w), h: r(c.h) }
}

/** Point on the finished picture (0–1) → on the original photo (0–1). */
export function outputToSource(
  srcW: number,
  srcH: number,
  p: EditParams,
  x: number,
  y: number
): [number, number] {
  const m = geometryMatrix(srcW, srcH, p)
  const z = m[2] * x + m[5] * y + m[8]
  return [(m[0] * x + m[3] * y + m[6]) / z, (m[1] * x + m[4] * y + m[7]) / z]
}

/** Point on the original photo (0–1) → on the finished picture (0–1, or outside when cropped away). */
export function sourceToOutput(
  srcW: number,
  srcH: number,
  p: EditParams,
  x: number,
  y: number
): [number, number] {
  const [a, d, g, b, e, h, c, f, i] = geometryMatrix(srcW, srcH, p) // column-major
  const A = e * i - f * h
  const B = f * g - d * i
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  const inv = [
    A,
    c * h - b * i,
    b * f - c * e,
    B,
    a * i - c * g,
    c * d - a * f,
    C,
    b * g - a * h,
    a * e - b * d
  ].map((v) => v / det)
  const z = inv[6] * x + inv[7] * y + inv[8]
  return [(inv[0] * x + inv[1] * y + inv[2]) / z, (inv[3] * x + inv[4] * y + inv[5]) / z]
}
