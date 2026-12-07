import type { MediaItem, MediaQuery } from '@shared/types'

export const PAGE_SIZE = 500
const MAX_PAGES = 20

/** Fetches query results in pages by global index; keeps the most recent pages (LRU). */
export class MediaPages {
  private pages = new Map<number, MediaItem[]>()
  private inflight = new Set<number>()
  private stale = new Set<number>()
  private listeners = new Set<() => void>()

  constructor(readonly query: MediaQuery) {}

  get(index: number): MediaItem | undefined {
    const p = Math.floor(index / PAGE_SIZE)
    const page = this.pages.get(p)
    if (!page) return undefined
    // refresh LRU position
    this.pages.delete(p)
    this.pages.set(p, page)
    return page[index - p * PAGE_SIZE]
  }

  /** Make sure items [start, end] are loaded (or loading). */
  ensure(start: number, end: number): void {
    for (let p = Math.floor(start / PAGE_SIZE); p <= Math.floor(end / PAGE_SIZE); p++) {
      if ((this.pages.has(p) && !this.stale.has(p)) || this.inflight.has(p)) continue
      this.inflight.add(p)
      window.picx
        .queryMedia(this.query, p * PAGE_SIZE, PAGE_SIZE)
        .then((items) => {
          this.pages.set(p, items)
          this.stale.delete(p)
          while (this.pages.size > MAX_PAGES) this.pages.delete(this.pages.keys().next().value!)
          this.notify()
        })
        .finally(() => this.inflight.delete(p))
    }
  }

  /** Library changed: keep showing current data but refetch on next ensure(). */
  invalidate(): void {
    for (const p of this.pages.keys()) this.stale.add(p)
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private notify(): void {
    for (const l of this.listeners) l()
  }
}
