import { createHash } from 'crypto'
import { existsSync, mkdirSync } from 'fs'
import { readFile, rename, stat, writeFile } from 'fs/promises'
import { join } from 'path'
import sharp from '../imaging'
import { MODEL_ID } from '@shared/models'
import type { CatalogSource } from './catalog'
import type { ModelStore } from './store'
import { styledName } from './styledName'

/** A media id, or `clip-<hex>` for a picture of the Clipboard page. */
export const STYLE_TARGET = /^(\d+|clip-[0-9a-f]{16})$/
const REF = /^[0-9a-f]{16}$/
const REF_SIDE = 1024

export type StyledResult = { file: string } | { missing: 'model' | 'photo' | 'ref' }

/**
 * Photos restyled by AI models: made once by the engine and kept in the cache, keyed by the photo's size and time
 * (a changed photo is styled again), the style and, for "your own style", the style picture.
 */
export class StyledService {
  private making = new Map<string, Promise<StyledResult>>()

  constructor(
    private opts: {
      cache: string
      refs: string
      store: ModelStore
      catalog: CatalogSource
      engine: { call(method: string, params: Record<string, unknown>): Promise<unknown> }
      source(target: string): Promise<string | null>
    }
  ) {}

  async get(target: string, styleId: string, ref?: string): Promise<StyledResult> {
    if (
      !STYLE_TARGET.test(target) ||
      !MODEL_ID.test(styleId) ||
      (ref !== undefined && !REF.test(ref))
    )
      return { missing: 'photo' }
    const entry = this.opts.catalog.current().models.find((m) => m.id === styleId)
    const model = this.opts.store.file(styleId)
    if (!entry || !model) return { missing: 'model' }
    let styleImage: string | null = null
    if (entry.recipe.styleImage) {
      styleImage = ref ? this.refPath(ref) : null
      if (!styleImage || !existsSync(styleImage)) return { missing: 'ref' }
    }
    const photo = await this.opts.source(target)
    const s = photo ? await stat(photo).catch(() => null) : null
    if (!photo || !s) return { missing: 'photo' }
    const out = join(
      this.opts.cache,
      styledName(target, s.size, s.mtimeMs, styleId, styleImage ? ref : undefined)
    )
    if (existsSync(out)) return { file: out }
    const running = this.making.get(out)
    if (running) return running
    const job = (async (): Promise<StyledResult> => {
      mkdirSync(this.opts.cache, { recursive: true })
      await this.opts.engine.call('stylize', {
        photo,
        model,
        recipe: entry.recipe,
        out,
        ...(styleImage ? { style_image: styleImage } : {})
      })
      return { file: out }
    })().finally(() => this.making.delete(out))
    this.making.set(out, job)
    return job
  }

  /** Keep a copy of a style picture (at most 1024 px); the same picture always gives the same ref. */
  async addRef(path: string): Promise<string> {
    const jpg = await sharp(await readFile(path), { failOn: 'none' })
      .rotate()
      .resize(REF_SIDE, REF_SIDE, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 92 })
      .toBuffer()
    const ref = createHash('sha256').update(jpg).digest('hex').slice(0, 16)
    const file = this.refPath(ref)
    if (!existsSync(file)) {
      mkdirSync(this.opts.refs, { recursive: true })
      await writeFile(`${file}.tmp`, jpg)
      await rename(`${file}.tmp`, file)
    }
    return ref
  }

  private refPath(ref: string): string {
    return join(this.opts.refs, `${ref}.jpg`)
  }
}

const ROUTE = /^picx:\/\/styled\/([^/?#]+)\/([^/?#]+)(?:\?ref=([0-9a-f]{16}))?$/

/** `picx://styled/<target>/<styleId>[?ref=<hex>]`: the PNG; 404 with `x-picx-missing` when it can't be made; null for other URLs. */
export async function styledResponse(url: string, styled: StyledService): Promise<Response | null> {
  if (!url.startsWith('picx://styled/')) return null
  const m = ROUTE.exec(url)
  const missing = (what: string): Response =>
    new Response('Not found', {
      status: 404,
      headers: {
        'x-picx-missing': what,
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'x-picx-missing'
      }
    })
  if (!m) return missing('photo')
  try {
    const r = await styled.get(m[1], m[2], m[3])
    if ('missing' in r) return missing(r.missing)
    return new Response(new Uint8Array(await readFile(r.file)), {
      headers: {
        'content-type': 'image/png',
        'cache-control': 'no-cache',
        'access-control-allow-origin': '*'
      }
    })
  } catch (err) {
    return new Response(err instanceof Error ? err.message : String(err), {
      status: 500,
      headers: { 'access-control-allow-origin': '*' }
    })
  }
}
