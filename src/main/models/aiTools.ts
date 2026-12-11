import { createHash, randomBytes } from 'crypto'
import { existsSync, mkdirSync } from 'fs'
import { readFile, readdir, rm, stat, writeFile } from 'fs/promises'
import { basename, dirname, join } from 'path'
import { tmpdir } from 'os'
import { MAX_TAPS, pointsSpec, type Stroke, type TapPoint } from '@shared/edits'
import { MODEL_ID, partsOf, recipeSupported, type ModelEntry, type ModelUse } from '@shared/models'
import type { CatalogSource } from './catalog'
import type { ModelStore } from './store'
import { STYLE_TARGET } from './styled'

export type AiMissing = 'model' | 'photo' | 'part' | 'patch'
export type AiResult = { file: string } | { missing: AiMissing }
export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export type ErasureResult = { file: string; hash: string; box: Box } | { missing: AiMissing }

const PART = /^[a-z0-9-]{1,30}$/
const TEMP = /^picx-enlarge-[0-9a-f]{16}-(in|out)\.png$/

/** Remove one of enlarge's own temporary files, and nothing else. */
async function removeOwnTemp(path: string): Promise<void> {
  if (dirname(path) === tmpdir() && TEMP.test(basename(path))) await rm(path, { force: true })
}
const HASH = /^[0-9a-f]{16}$/

export { pointsSpec }

/** The clicks a spec names, or null if it is not one. */
export function parsePoints(spec: string): TapPoint[] | null {
  const parts = spec.split('_')
  if (!spec || parts.length > MAX_TAPS) return null
  const out: TapPoint[] = []
  for (const p of parts) {
    const m = /^(0(?:\.\d{1,5})?|1(?:\.0{1,5})?)~(0(?:\.\d{1,5})?|1(?:\.0{1,5})?)~([01])$/.exec(p)
    if (!m) return null
    out.push({ x: Number(m[1]), y: Number(m[2]), on: m[3] === '1' })
  }
  return out
}

/** What names an erasure: its strokes. */
export const strokesHash = (strokes: Stroke[]): string =>
  createHash('sha256').update(JSON.stringify(strokes)).digest('hex').slice(0, 16)

/**
 * What AI tools make from a photo: masks (where its parts are), the photo colourised, erase patches; made by the
 * engine once and kept in the cache under `<cache>/{masks,colorized,erase}`, named
 * `<target>-<size>-<mtimeMs>-<model>-<sha8>…` so a changed photo or another model makes them again. Also enlarges
 * pictures for export.
 */
export class AiService {
  private making = new Map<string, Promise<unknown>>()

  constructor(
    private opts: {
      /** `<userData>/cache` */
      cache: string
      store: ModelStore
      catalog: CatalogSource
      engine: { call(method: string, params: Record<string, unknown>): Promise<unknown> }
      source(target: string): Promise<string | null>
    }
  ) {}

  /** A downloaded, understood model: this one (when given) or the first of this kind. */
  private model(use: ModelUse, id?: string): { entry: ModelEntry; file: string } | null {
    const all = this.opts.catalog.current().models
    for (const entry of id ? all.filter((m) => m.id === id) : all) {
      if (entry.use !== use || !recipeSupported(entry.recipe)) continue
      const file = this.opts.store.file(entry.id)
      if (file) return { entry, file }
    }
    return null
  }

  /** The photo and the start of the cache names of what is made from it with this model. */
  private async base(
    target: string,
    entry: ModelEntry
  ): Promise<{ photo: string; name: string } | null> {
    if (!STYLE_TARGET.test(target)) return null
    const photo = await this.opts.source(target)
    const s = photo ? await stat(photo).catch(() => null) : null
    if (!photo || !s) return null
    return {
      photo,
      name: `${target}-${s.size}-${Math.floor(s.mtimeMs)}-${entry.id}-${entry.sha256.slice(0, 8)}`
    }
  }

  /** Run `make` once for this file, however many ask at the same time. */
  private once<T>(file: string, make: () => Promise<T>): Promise<T> {
    const running = this.making.get(file)
    if (running) return running as Promise<T>
    const job = make().finally(() => this.making.delete(file))
    this.making.set(file, job)
    return job
  }

  async mask(target: string, modelId: string, parts: string[]): Promise<AiResult> {
    if (!STYLE_TARGET.test(target)) return { missing: 'photo' }
    if (!MODEL_ID.test(modelId) || !parts.length || !parts.every((p) => PART.test(p)))
      return { missing: 'part' }
    const m = this.model('mask', modelId)
    if (!m) return { missing: 'model' }
    const known = partsOf(m.entry)
    const wanted = [...new Set(parts)].sort()
    const classes = wanted.map((p) => known.find((k) => k.id === p)?.classes)
    if (classes.some((c) => !c)) return { missing: 'part' }
    const b = await this.base(target, m.entry)
    if (!b) return { missing: 'photo' }
    const dir = join(this.opts.cache, 'masks')
    const file = join(dir, `${b.name}-${wanted.join('+')}.png`)
    if (existsSync(file)) return { file }
    // made before with an earlier version of this model: keep it, so the area doesn't change by itself
    const prefix = b.name.slice(0, -9) // without `-<sha8>`
    const suffix = `-${wanted.join('+')}.png`
    const earlier = (await readdir(dir).catch(() => [] as string[])).find(
      (f) =>
        f.startsWith(`${prefix}-`) &&
        f.endsWith(suffix) &&
        /^[0-9a-f]{8}$/.test(f.slice(prefix.length + 1, -suffix.length))
    )
    if (earlier) return { file: join(dir, earlier) }
    return this.once(file, async () => {
      mkdirSync(dir, { recursive: true })
      await this.opts.engine.call('mask', {
        photo: b.photo,
        model: m.file,
        recipe: m.entry.recipe,
        parts: classes,
        out: file
      })
      return { file }
    })
  }

  async colorized(target: string): Promise<AiResult> {
    if (!STYLE_TARGET.test(target)) return { missing: 'photo' }
    const m = this.model('colorize')
    if (!m) return { missing: 'model' }
    const b = await this.base(target, m.entry)
    if (!b) return { missing: 'photo' }
    const dir = join(this.opts.cache, 'colorized')
    const file = join(dir, `${b.name}.png`)
    if (existsSync(file)) return { file }
    return this.once(file, async () => {
      mkdirSync(dir, { recursive: true })
      await this.opts.engine.call('colorize', {
        photo: b.photo,
        model: m.file,
        recipe: m.entry.recipe,
        out: file
      })
      return { file }
    })
  }

  /**
   * Tap to select: the three candidate masks for these clicks (smallest first) and which one the model thinks best;
   * made once per photo, model and clicks.
   */
  async select(
    target: string,
    modelId: string,
    points: TapPoint[]
  ): Promise<{ files: string[]; best: number } | { missing: AiMissing }> {
    if (!STYLE_TARGET.test(target)) return { missing: 'photo' }
    if (!MODEL_ID.test(modelId) || !points.length || points.length > MAX_TAPS)
      return { missing: 'part' }
    const m = this.model('select', modelId)
    if (!m) return { missing: 'model' }
    const b = await this.base(target, m.entry)
    if (!b) return { missing: 'photo' }
    const dir = join(this.opts.cache, 'select')
    const hash = createHash('sha256').update(pointsSpec(points)).digest('hex').slice(0, 16)
    const stem = join(dir, `${b.name}-${hash}`)
    const files = [0, 1, 2].map((k) => `${stem}-${k}.png`)
    const read = async (): Promise<{ files: string[]; best: number }> => {
      const best = Number(JSON.parse(await readFile(`${stem}.json`, 'utf8')).best)
      return { files, best: [0, 1, 2].includes(best) ? best : 0 }
    }
    if (files.every((f) => existsSync(f)) && existsSync(`${stem}.json`)) return read()
    return this.once(stem, async () => {
      mkdirSync(dir, { recursive: true })
      const r = (await this.opts.engine.call('select', {
        photo: b.photo,
        model: m.file,
        recipe: m.entry.recipe,
        points,
        out: stem
      })) as { best: number }
      await writeFile(`${stem}.json`, JSON.stringify({ best: r.best }))
      return read()
    })
  }

  /** How near each place in the photo is (white near), from the depth model; made once per photo. */
  depth(target: string): Promise<AiResult> {
    return this.whole(target, 'depth', 'depth')
  }

  /** The photo with camera shake fixed by the deblur model; made once per photo (a minute or so). */
  deblurred(target: string): Promise<AiResult> {
    return this.whole(target, 'deblur', 'deblurred')
  }

  /** The photo's faces restored by the restore model (transparent elsewhere); made once per photo. */
  restored(target: string): Promise<AiResult> {
    return this.whole(target, 'restore', 'restored')
  }

  /** A picture made from the whole photo by the first downloaded model of this kind, kept in `cache/<dir>`. */
  private async whole(
    target: string,
    use: 'depth' | 'deblur' | 'restore',
    dirName: string
  ): Promise<AiResult> {
    if (!STYLE_TARGET.test(target)) return { missing: 'photo' }
    const m = this.model(use)
    if (!m) return { missing: 'model' }
    const b = await this.base(target, m.entry)
    if (!b) return { missing: 'photo' }
    const dir = join(this.opts.cache, dirName)
    const file = join(dir, `${b.name}.png`)
    if (existsSync(file)) return { file }
    return this.once(file, async () => {
      mkdirSync(dir, { recursive: true })
      await this.opts.engine.call(use, {
        photo: b.photo,
        model: m.file,
        recipe: m.entry.recipe,
        out: file
      })
      return { file }
    })
  }

  /** The patch for an erasure: made from its strokes when needed (or, with only its hash, when already made). */
  async erasure(target: string, strokes: Stroke[] | string): Promise<ErasureResult> {
    if (!STYLE_TARGET.test(target)) return { missing: 'photo' }
    const hash = typeof strokes === 'string' ? strokes : strokesHash(strokes)
    if (!HASH.test(hash)) return { missing: 'patch' }
    const m = this.model('erase')
    if (!m) return { missing: 'model' }
    const b = await this.base(target, m.entry)
    if (!b) return { missing: 'photo' }
    const dir = join(this.opts.cache, 'erase')
    const file = join(dir, `${b.name}-${hash}.png`)
    const boxFile = file.replace(/\.png$/, '.json')
    const read = async (): Promise<ErasureResult> => ({
      file,
      hash,
      box: JSON.parse(await readFile(boxFile, 'utf8')) as Box
    })
    if (existsSync(file) && existsSync(boxFile)) return read()
    if (typeof strokes === 'string') return { missing: 'patch' }
    return this.once(file, async () => {
      mkdirSync(dir, { recursive: true })
      const box = (await this.opts.engine.call('erase', {
        photo: b.photo,
        model: m.file,
        recipe: m.entry.recipe,
        strokes,
        out: file
      })) as Box
      await writeFile(boxFile, JSON.stringify({ x: box.x, y: box.y, w: box.w, h: box.h }))
      return read()
    })
  }

  /** The picture enlarged 2 or 4 times by the downloaded enlarging model. */
  async enlarge(png: Uint8Array, scale: 2 | 4): Promise<Uint8Array> {
    const m = this.model('upscale')
    if (!m) throw new Error('No enlarging model is downloaded')
    const tmp = join(tmpdir(), `picx-enlarge-${randomBytes(8).toString('hex')}`)
    try {
      await writeFile(`${tmp}-in.png`, png)
      await this.opts.engine.call('upscale', {
        png: `${tmp}-in.png`,
        model: m.file,
        recipe: m.entry.recipe,
        scale,
        out: `${tmp}-out.png`
      })
      return new Uint8Array(await readFile(`${tmp}-out.png`))
    } finally {
      await removeOwnTemp(`${tmp}-in.png`)
      await removeOwnTemp(`${tmp}-out.png`)
    }
  }
}

const ROUTE =
  /^picx:\/\/(mask|colorized|erase|select|depth|deblurred|restored)\/([^/?#]+)(?:\/([^/?#]+))?(?:\/([^/?#]+))?(?:\/([^/?#]+))?$/

/**
 * `picx://mask/<target>/<model>/<part+part>`, `picx://colorized/<target>`, `picx://erase/<target>/<hash>` (its box in
 * `x-picx-box`), `picx://select/<target>/<model>/<points>/<0|1|2|auto>` (which candidate in `x-picx-pick`),
 * `picx://depth/<target>`, `picx://deblurred/<target>`, `picx://restored/<target>`: the PNG; 404 with `x-picx-missing` when it can't be made; null
 * for other URLs.
 */
export async function aiResponse(url: string, ai: AiService): Promise<Response | null> {
  if (!/^picx:\/\/(mask|colorized|erase|select|depth|deblurred|restored)\//.test(url)) return null
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'x-picx-missing, x-picx-box, x-picx-pick'
  }
  const missing = (what: string): Response =>
    new Response('Not found', { status: 404, headers: { 'x-picx-missing': what, ...cors } })
  const m = ROUTE.exec(url)
  if (!m) return missing('photo')
  const [, kind, target, a, b, c] = m
  if (kind !== 'select' && c) return missing('photo')
  try {
    let file: string
    const headers: Record<string, string> = {
      'content-type': 'image/png',
      'cache-control': 'no-cache',
      ...cors
    }
    if (kind === 'mask') {
      if (!a || !b) return missing('part')
      const r = await ai.mask(target, a, b.split('+'))
      if ('missing' in r) return missing(r.missing)
      file = r.file
    } else if (kind === 'select') {
      const points = b ? parsePoints(b) : null
      if (!a || !points || !c || !/^(0|1|2|auto)$/.test(c)) return missing('part')
      const r = await ai.select(target, a, points)
      if ('missing' in r) return missing(r.missing)
      const pick = c === 'auto' ? r.best : Number(c)
      file = r.files[pick]
      headers['x-picx-pick'] = String(pick)
    } else if (kind === 'colorized' || kind === 'depth' || kind === 'deblurred' || kind === 'restored') {
      if (a) return missing('photo')
      const r = await (kind === 'colorized'
        ? ai.colorized(target)
        : kind === 'depth'
          ? ai.depth(target)
          : kind === 'restored'
            ? ai.restored(target)
            : ai.deblurred(target))
      if ('missing' in r) return missing(r.missing)
      file = r.file
    } else {
      if (!a || b) return missing('patch')
      const r = await ai.erasure(target, a)
      if ('missing' in r) return missing(r.missing)
      file = r.file
      headers['x-picx-box'] = [r.box.x, r.box.y, r.box.w, r.box.h].join(',')
    }
    return new Response(new Uint8Array(await readFile(file)), { headers })
  } catch (err) {
    return new Response(err instanceof Error ? err.message : String(err), {
      status: 500,
      headers: { 'access-control-allow-origin': '*' }
    })
  }
}
