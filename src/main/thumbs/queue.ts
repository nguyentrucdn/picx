import { EventEmitter } from 'events'
import { existsSync } from 'fs'
import type { ThumbState } from '@shared/types'
import type { Db } from '../db/db'
import { getById, listByThumbState, setThumbState, type StoredMedia } from '../library/media'
import { previewPath, thumbPath } from '../paths'
import { renderThumbAndPreview, type RenderResult } from './render'

export interface ThumbQueueOptions {
  concurrency?: number
  render?: typeof renderThumbAndPreview
  renderVideo?(item: StoredMedia): Promise<RenderResult>
}

/**
 * Renders thumbnails/previews for pending media with bounded concurrency.
 * Events: 'item' (id, state), 'progress' (remaining).
 */
export class ThumbQueue extends EventEmitter {
  private queue: number[] = []
  private queued = new Set<number>()
  private active = 0
  private rendering = new Map<string, Promise<ThumbState>>()
  private waiters: (() => void)[] = []
  private concurrency: number

  constructor(
    private db: Db,
    private userData: string,
    private opts: ThumbQueueOptions = {}
  ) {
    super()
    this.concurrency = opts.concurrency ?? 4
  }

  get remaining(): number {
    return this.queue.length + this.active
  }

  enqueuePending(): void {
    for (const m of listByThumbState(this.db, 'pending')) {
      if (m.kind === 'video' && !this.opts.renderVideo) continue
      if (!this.queued.has(m.id)) {
        this.queued.add(m.id)
        this.queue.push(m.id)
      }
    }
    this.pump()
  }

  idle(): Promise<void> {
    if (this.remaining === 0) return Promise.resolve()
    return new Promise((r) => this.waiters.push(r))
  }

  private pump(): void {
    while (this.active < this.concurrency && this.queue.length) {
      const id = this.queue.shift()!
      this.active++
      void this.process(id).finally(() => {
        this.active--
        this.queued.delete(id)
        this.emit('progress', this.remaining)
        if (this.remaining === 0) this.waiters.splice(0).forEach((w) => w())
        else this.pump()
      })
    }
  }

  private async process(id: number): Promise<void> {
    const m = getById(this.db, id)
    if (!m || m.thumbState !== 'pending' || m.status !== 'ok') return
    // Identical copies share their cache files: only one of them renders, the others wait for it.
    let job = this.rendering.get(m.contentHash)
    if (!job) {
      job = this.render(m).finally(() => this.rendering.delete(m.contentHash))
      this.rendering.set(m.contentHash, job)
    }
    const state = await job
    // The file may have changed while rendering; only commit if the row still matches.
    const now = getById(this.db, id)
    if (now && now.contentHash === m.contentHash) setThumbState(this.db, id, state)
    this.emit('item', id, state)
  }

  private async render(m: StoredMedia): Promise<ThumbState> {
    if (existsSync(previewPath(this.userData, m.contentHash)) && existsSync(thumbPath(this.userData, m.contentHash))) return 'ready'
    if (m.kind === 'video') return this.opts.renderVideo!(m).catch(() => 'failed' as const)
    const render = this.opts.render ?? renderThumbAndPreview
    return render(m.path, this.userData, m.contentHash).catch(() => 'failed' as const)
  }
}
