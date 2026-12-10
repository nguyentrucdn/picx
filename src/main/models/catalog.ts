import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { MODEL_ID, parseCatalog, type Catalog } from '@shared/models'

/** Where the catalog of AI models lives in the repo; picx refreshes from it when Settings › AI models opens. */
export const REMOTE_CATALOG =
  'https://raw.githubusercontent.com/nguyentrucdn/picx/main/models/catalog.json'

const EMPTY: Catalog = { version: 1, models: [] }

function readCatalog(file: string): Catalog | null {
  try {
    return parseCatalog(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return null
  }
}

/** Write through a temp file, so a crash never leaves half a file. */
function writeAtomic(file: string, data: string | Uint8Array): void {
  const tmp = `${file}.tmp`
  writeFileSync(tmp, data)
  renameSync(tmp, file)
}

/**
 * The catalog of AI models: bundled with picx, refreshed from the repo, the last good copy kept in `dir`. Whichever of
 * the bundled and stored copies is newer is used; a bad or unreachable remote changes nothing.
 */
export class CatalogSource {
  private catalog: Catalog
  private fetchFn: typeof fetch
  private timeoutMs: number

  constructor(
    private opts: {
      bundled: string
      dir: string
      remote: string | null
      fetch?: typeof fetch
      timeoutMs?: number
    }
  ) {
    this.fetchFn = opts.fetch ?? fetch
    this.timeoutMs = opts.timeoutMs ?? 8000
    const bundled = readCatalog(join(opts.bundled, 'catalog.json')) ?? EMPTY
    const stored = readCatalog(join(opts.dir, 'catalog.json'))
    this.catalog = stored && (stored.updated ?? '') >= (bundled.updated ?? '') ? stored : bundled
  }

  current(): Catalog {
    return this.catalog
  }

  /** Fetch the remote catalog and its new samples; on any failure the current catalog stays. */
  async refresh(): Promise<Catalog> {
    if (!this.opts.remote) return this.catalog
    const got = await this.get(this.opts.remote)
    const next = got
      ? (() => {
          try {
            return parseCatalog(JSON.parse(got.toString('utf8')))
          } catch {
            return null
          }
        })()
      : null
    if (!next) return this.catalog
    mkdirSync(join(this.opts.dir, 'samples'), { recursive: true })
    writeAtomic(join(this.opts.dir, 'catalog.json'), JSON.stringify(next))
    this.catalog = next
    const base = new URL('samples/', this.opts.remote)
    await Promise.all(
      next.models.map(async (m) => {
        if (this.samplePath(m.id)) return
        const img = await this.get(new URL(m.sample, base).toString())
        if (img) writeAtomic(join(this.opts.dir, 'samples', m.sample), img)
      })
    )
    return this.catalog
  }

  /** The sample picture of a listed model: downloaded, else bundled; null if neither. */
  samplePath(id: string): string | null {
    if (!MODEL_ID.test(id)) return null
    const m = this.catalog.models.find((x) => x.id === id)
    if (!m) return null
    for (const f of [
      join(this.opts.dir, 'samples', m.sample),
      join(this.opts.bundled, 'samples', m.sample)
    ])
      if (existsSync(f)) return f
    return null
  }

  private async get(url: string): Promise<Buffer | null> {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), this.timeoutMs)
    try {
      const res = await this.fetchFn(url, { signal: ac.signal })
      return res.ok ? Buffer.from(await res.arrayBuffer()) : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }
}
