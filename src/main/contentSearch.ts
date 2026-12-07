import type { SupervisorLike } from './analysis'
import type { Db } from './db/db'
import { saveHits } from './library/search'

const MIN_CHARS = 3
const MAX_CHARS = 500

/** Trimmed and cut to length by whole characters: half an emoji is not valid text. */
const clean = (text: string): string => [...text.trim().toWellFormed()].slice(0, MAX_CHARS).join('')

/** Finds photos by what is in them, by asking the engine. */
export class ContentSearch {
  constructor(
    private db: Db,
    private sup: SupervisorLike
  ) {}

  /** `token`: the result set for MediaQuery.search; null when content search can't run. */
  async search(text: string): Promise<{ token: number | null; unanalyzed: number }> {
    const words = clean(text)
    if ([...words].length < MIN_CHARS) return { token: saveHits(this.db, []), unanalyzed: 0 }
    try {
      const r = (await this.call('search', { text: words })) as { hits: [number, number][]; unanalyzed: number }
      return { token: saveHits(this.db, r.hits), unanalyzed: r.unanalyzed }
    } catch {
      return { token: null, unanalyzed: 0 }
    }
  }

  /** The words as a vector, to keep with a saved search. */
  async embed(text: string): Promise<Buffer> {
    const r = (await this.call('embed', { text: clean(text) })) as { embedding: string }
    return Buffer.from(r.embedding, 'base64')
  }

  /** Recompute which photos are in each collection. */
  async refresh(): Promise<void> {
    await this.call('refresh_collections', {})
  }

  /** The engine exits by itself when idle, possibly just as a request arrives: ask a fresh one once. */
  private async call(method: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.sup.call(method, params)
    } catch (err) {
      if (!/engine exited|engine not running|EPIPE/.test(String(err))) throw err
      return this.sup.call(method, params)
    }
  }
}
