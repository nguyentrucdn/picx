import { watch, type FSWatcher } from 'chokidar'
import { basename } from 'path'
import type { Folder } from '@shared/types'

export interface WatcherOptions {
  debounceMs?: number
  stabilityMs?: number
  rescan(folderId: number): Promise<void>
}

interface Entry {
  w: FSWatcher
  timer?: NodeJS.Timeout
  running: boolean
  again: boolean
}

/** Watches library folders and runs one debounced, non-overlapping rescan per folder. */
export class LibraryWatcher {
  private entries = new Map<number, Entry>()
  private debounceMs: number
  private stabilityMs: number

  constructor(private opts: WatcherOptions) {
    this.debounceMs = opts.debounceMs ?? 1500
    this.stabilityMs = opts.stabilityMs ?? 1000
  }

  async watch(folder: Folder): Promise<void> {
    await this.unwatch(folder.id)
    const w = watch(folder.path, {
      ignoreInitial: true,
      ignored: (p: string) => p !== folder.path && basename(p).startsWith('.'),
      awaitWriteFinish: { stabilityThreshold: this.stabilityMs, pollInterval: 50 }
    })
    const entry: Entry = { w, running: false, again: false }
    this.entries.set(folder.id, entry)
    w.on('all', (event) => {
      if (event === 'add' || event === 'change' || event === 'unlink' || event === 'addDir' || event === 'unlinkDir') {
        this.schedule(folder.id)
      }
    })
    w.on('error', () => this.schedule(folder.id))
    await new Promise<void>((resolve) => w.once('ready', () => resolve()))
  }

  async unwatch(folderId: number): Promise<void> {
    const e = this.entries.get(folderId)
    if (!e) return
    this.entries.delete(folderId)
    clearTimeout(e.timer)
    await e.w.close()
  }

  async close(): Promise<void> {
    await Promise.all([...this.entries.keys()].map((id) => this.unwatch(id)))
  }

  private schedule(folderId: number): void {
    const e = this.entries.get(folderId)
    if (!e) return
    clearTimeout(e.timer)
    e.timer = setTimeout(() => void this.run(folderId), this.debounceMs)
  }

  private async run(folderId: number): Promise<void> {
    const e = this.entries.get(folderId)
    if (!e) return
    if (e.running) {
      e.again = true
      return
    }
    e.running = true
    try {
      await this.opts.rescan(folderId)
    } catch {
      // a failed rescan is retried on the next change
    } finally {
      e.running = false
    }
    if (e.again && this.entries.get(folderId) === e) {
      e.again = false
      await this.run(folderId)
    }
  }
}
