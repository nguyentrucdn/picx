/**
 * AI models picx can download (the catalog), how each one wants its pictures (the recipe), and the built-in styles,
 * which need no model.
 */

/**
 * style: restyle a photo. mask: find parts of it. erase: fill in what is brushed over. colorize: colour a grey photo.
 * upscale: enlarge. select: find the thing under clicked points (Tap to select). depth: how near each place is.
 * deblur: fix camera shake. text: read words in photos (with `extra`, the second model: the reader). restore:
 * restore faces.
 */
export type ModelUse =
  | 'style'
  | 'mask'
  | 'erase'
  | 'colorize'
  | 'upscale'
  | 'select'
  | 'depth'
  | 'deblur'
  | 'text'
  | 'restore'
export type Range = '0..1' | '-1..1' | '0..255'

/** How a picture goes into the model and comes out of it. Only these values are understood. */
export interface Recipe {
  layout: 'nchw' | 'nhwc'
  range: Range
  /** The output's range, when not the same as the input's. */
  outRange?: Range
  channels: 'rgb' | 'bgr'
  /** Each side is rounded to a multiple of this. */
  multiple: number
  /** The model only takes this size [width, height]; null for any size. */
  fixed: [number, number] | null
  /** The longest side the model is run at. */
  maxSide: number
  /** A second input: the picture whose look is copied, as size × size. */
  styleImage?: { size: number }
  /** False when the model takes one picture without a batch dimension. Default true. */
  batch?: boolean
  /**
   * 'imagenet': after `range` 0..1, subtract the ImageNet mean and divide by its spread. 'center': after 0..1,
   * subtract 0.5.
   */
  norm?: 'imagenet' | 'center'
  /** The output is light where it should be dark (drawings as white lines on black). */
  invert?: boolean
  /**
   * What the model gives: a picture (default); a class per pixel (scores per channel); one channel 0–1 (a cut-out);
   * or the two colour channels of Lab (colourising).
   */
  output?: 'image' | 'classes' | 'alpha' | 'ab'
  /** The output is this many times the input's size (enlarging). */
  scale?: 2 | 4
  /** An 'alpha' output is raw scores: turned into 0–1 by the logistic function. */
  sigmoid?: boolean
  /** A model of aligned faces (face parts): each face is found, aligned, and given to it on its own. */
  faces?: boolean
  /** A text reader's characters, in the order of its outputs (after "nothing"; a space is added at the end). */
  charset?: string
}

/** A part a mask model can find: the output classes that make it (for 'alpha', 1 is the cut-out and 0 the rest). */
export interface Part {
  id: string
  name: string
  classes: number[]
}

const RECIPE_KEYS = [
  'layout',
  'range',
  'outRange',
  'channels',
  'multiple',
  'fixed',
  'maxSide',
  'styleImage',
  'batch',
  'norm',
  'invert',
  'output',
  'scale',
  'sigmoid',
  'charset',
  'faces'
]

export interface ModelEntry {
  id: string
  group: string
  name: string
  use: ModelUse
  url: string
  bytes: number
  sha256: string
  licence: string
  licenceUrl: string
  sourceUrl: string
  /** File name of the sample picture beside the catalog. */
  sample: string
  note?: string
  /** A second file the model needs (the text reader's recogniser), checked the same way. */
  extra?: { url: string; bytes: number; sha256: string }
  /** Mask models: the parts they find. Read with partsOf. */
  parts?: Part[]
  /** Checked separately: an entry whose recipe this picx doesn't understand is listed as needing a newer picx. */
  recipe: Recipe
}

export interface Catalog {
  version: 1
  /** ISO date; the newer of the bundled and stored catalogs is used. */
  updated?: string
  models: ModelEntry[]
}

export type ModelState =
  | { kind: 'absent' }
  | { kind: 'downloading'; fraction: number }
  | { kind: 'ready' }
  | { kind: 'failed'; reason: string }

export interface ModelInfo {
  entry: ModelEntry
  state: ModelState
  /** False for a downloaded model the catalog no longer lists. */
  listed: boolean
  /** False when this picx doesn't understand the model's recipe. */
  supported: boolean
}

export const MODEL_ID = /^[a-z0-9-]{1,40}$/
const USES: ModelUse[] = [
  'style',
  'mask',
  'erase',
  'colorize',
  'upscale',
  'select',
  'depth',
  'deblur',
  'text',
  'restore'
]
const RANGES: Range[] = ['0..1', '-1..1', '0..255']

const isObj = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)
const str = (x: unknown, max = 500): x is string =>
  typeof x === 'string' && x.length > 0 && x.length <= max
const https = (x: unknown): x is string => {
  if (!str(x, 2000)) return false
  try {
    return new URL(x).protocol === 'https:'
  } catch {
    return false
  }
}
const side = (x: unknown): x is number =>
  Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 8192

/** A recipe this picx can follow exactly; any setting it doesn't know makes it unsupported (a newer picx's model). */
export function recipeSupported(r: unknown): r is Recipe {
  if (!isObj(r)) return false
  if (Object.keys(r).some((k) => !RECIPE_KEYS.includes(k))) return false
  if (r.batch !== undefined && typeof r.batch !== 'boolean') return false
  if (r.invert !== undefined && typeof r.invert !== 'boolean') return false
  if (r.norm !== undefined && r.norm !== 'imagenet' && r.norm !== 'center') return false
  if (r.output !== undefined && !['image', 'classes', 'alpha', 'ab'].includes(r.output as string))
    return false
  if (r.scale !== undefined && r.scale !== 2 && r.scale !== 4) return false
  if (r.sigmoid !== undefined && typeof r.sigmoid !== 'boolean') return false
  if (r.charset !== undefined && !str(r.charset, 5000)) return false
  if (r.faces !== undefined && typeof r.faces !== 'boolean') return false
  if (r.layout !== 'nchw' && r.layout !== 'nhwc') return false
  if (!RANGES.includes(r.range as Range)) return false
  if (r.outRange !== undefined && !RANGES.includes(r.outRange as Range)) return false
  if (r.channels !== 'rgb' && r.channels !== 'bgr') return false
  if (!side(r.multiple) || !side(r.maxSide)) return false
  if (r.fixed !== null && !(Array.isArray(r.fixed) && r.fixed.length === 2 && r.fixed.every(side)))
    return false
  if (r.styleImage !== undefined && !(isObj(r.styleImage) && side(r.styleImage.size))) return false
  return true
}

function parseEntry(x: unknown): ModelEntry | null {
  if (!isObj(x)) return null
  const e = x
  if (!(typeof e.id === 'string' && MODEL_ID.test(e.id))) return null
  if (!str(e.group, 100) || !str(e.name, 100) || !USES.includes(e.use as ModelUse)) return null
  if (!https(e.url) || !https(e.licenceUrl) || !https(e.sourceUrl)) return null
  if (!(Number.isInteger(e.bytes) && (e.bytes as number) > 0)) return null
  if (!(typeof e.sha256 === 'string' && /^[0-9a-f]{64}$/.test(e.sha256))) return null
  if (!str(e.licence, 100) || !(typeof e.sample === 'string' && /^[\w.-]{1,100}$/.test(e.sample)))
    return null
  if (e.note !== undefined && !str(e.note, 300)) return null
  if (!isObj(e.recipe)) return null
  const more = e.extra
  if (
    more !== undefined &&
    !(
      isObj(more) &&
      https(more.url) &&
      Number.isInteger(more.bytes) &&
      (more.bytes as number) > 0 &&
      typeof more.sha256 === 'string' &&
      /^[0-9a-f]{64}$/.test(more.sha256)
    )
  )
    return null
  return {
    id: e.id,
    group: e.group,
    name: e.name,
    use: e.use as ModelUse,
    url: e.url,
    bytes: e.bytes as number,
    sha256: e.sha256,
    licence: e.licence,
    licenceUrl: e.licenceUrl,
    sourceUrl: e.sourceUrl,
    sample: e.sample,
    ...(e.note !== undefined ? { note: e.note as string } : {}),
    ...(Array.isArray(e.parts) ? { parts: e.parts as Part[] } : {}),
    ...(isObj(more)
      ? { extra: { url: more.url as string, bytes: more.bytes as number, sha256: more.sha256 as string } }
      : {}),
    recipe: e.recipe as unknown as Recipe
  }
}

/** The parts a mask model finds; only well-formed ones, and none for other models. */
export function partsOf(e: ModelEntry): Part[] {
  if (e.use !== 'mask' || !Array.isArray(e.parts)) return []
  return e.parts.filter(
    (p): p is Part =>
      isObj(p) &&
      typeof p.id === 'string' &&
      /^[a-z0-9-]{1,30}$/.test(p.id) &&
      str(p.name, 60) &&
      Array.isArray(p.classes) &&
      p.classes.length > 0 &&
      p.classes.every((c) => Number.isInteger(c) && c >= 0 && c < 1000)
  )
}

/** A catalog from anywhere (bundled, stored, downloaded); null if anything in it is malformed. */
export function parseCatalog(json: unknown): Catalog | null {
  if (!isObj(json) || json.version !== 1 || !Array.isArray(json.models)) return null
  if (json.updated !== undefined && !str(json.updated, 40)) return null
  const models: ModelEntry[] = []
  for (const m of json.models) {
    // a kind of model from a newer picx: not offered here, and no reason to refuse the rest
    if (isObj(m) && typeof m.use === 'string' && !USES.includes(m.use as ModelUse)) continue
    const e = parseEntry(m)
    if (!e || models.some((o) => o.id === e.id)) return null
    models.push(e)
  }
  return {
    version: 1,
    ...(json.updated !== undefined ? { updated: json.updated as string } : {}),
    models
  }
}

/** What downloading a model takes: its file and, if any, its second file. */
export const modelBytes = (e: ModelEntry): number => e.bytes + (e.extra?.bytes ?? 0)

export const BUILTIN_STYLES = [
  { id: 'fx-cartoon', name: 'Cartoon' },
  { id: 'fx-sketch', name: 'Sketch' },
  { id: 'fx-oil', name: 'Oil paint' },
  { id: 'fx-dots', name: 'Comic dots' },
  { id: 'fx-pixel', name: 'Pixel art' }
] as const

export type BuiltinStyleId = (typeof BUILTIN_STYLES)[number]['id']
export const isBuiltinStyle = (id: string): id is BuiltinStyleId =>
  BUILTIN_STYLES.some((s) => s.id === id)
