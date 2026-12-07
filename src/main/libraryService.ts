import { EventEmitter } from 'events'
import { stat } from 'fs/promises'
import { USER_ERRORS, type LibraryStatus } from '@shared/api'
import type { Folder } from '@shared/types'
import type { Db } from './db/db'
import { addFolder, getFolder, listFolders, removeFolder } from './library/folders'
import { scanFolder } from './scan/scanner'
import { LibraryWatcher } from './scan/watcher'
import { ThumbQueue } from './thumbs/queue'
import type { VideoProber } from './video/probe'

/**
 * Orchestrates scanning, watching and thumbnailing.
 * Events: 'changed' (throttled to ≤ 2/s), 'status' (LibraryStatus).
 */
export class LibraryService extends EventEmitter {
  readonly watcher: LibraryWatcher
  readonly thumbs: ThumbQueue
  private scanChain: Promise<void> = Promise.resolve()
  private scansQueued = 0
  private seen = 0
  private changeTimer: NodeJS.Timeout | null = null
  private changePending = false

  constructor(
    readonly db: Db,
    readonly userData: string,
    private video: VideoProber | null
  ) {
    super()
    this.watcher = new LibraryWatcher({ rescan: (id) => this.scan(id) })
    this.thumbs = new ThumbQueue(db, userData, {
      renderVideo: video ? (m) => video.renderThumb(m) : undefined
    })
    this.thumbs.on('item', () => this.changed())
    this.thumbs.on('progress', () => this.emitStatus())
  }

  get status(): LibraryStatus {
    return { scanning: this.scansQueued > 0, seen: this.seen, thumbsPending: this.thumbs.remaining }
  }

  async start(): Promise<void> {
    for (const f of listFolders(this.db)) {
      await this.watcher.watch(f).catch(() => undefined)
      void this.scan(f.id)
    }
    this.thumbs.enqueuePending()
  }

  /** Scans run one at a time across the whole library. */
  scan(folderId: number): Promise<void> {
    this.scansQueued++
    this.emitStatus()
    const job = this.scanChain.then(async () => {
      const folder = getFolder(this.db, folderId)
      if (!folder) return
      this.seen = 0
      await scanFolder(this.db, folder, {
        probeVideo: this.video ? (p) => this.video!.probe(p) : undefined,
        onProgress: (p) => {
          this.seen = p.seen
          this.emitStatus()
          this.changed()
        }
      })
    })
    this.scanChain = job
      .catch(() => undefined)
      .finally(() => {
        this.scansQueued--
        this.thumbs.enqueuePending()
        this.changed()
        this.emitStatus()
      })
    return this.scanChain
  }

  async addFolderPath(path: string): Promise<Folder> {
    const isDir = await stat(path).then((s) => s.isDirectory(), () => false)
    if (!isDir) throw new Error(USER_ERRORS.notAFolder)
    const { folder, absorbed } = addFolder(this.db, path)
    for (const id of absorbed) await this.watcher.unwatch(id)
    await this.watcher.watch(folder).catch(() => undefined)
    this.changed()
    void this.scan(folder.id)
    return folder
  }

  async removeFolder(id: number): Promise<void> {
    await this.watcher.unwatch(id)
    removeFolder(this.db, id)
    this.changed()
  }

  changed(): void {
    if (this.changeTimer) {
      this.changePending = true
      return
    }
    this.emit('changed')
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null
      if (this.changePending) {
        this.changePending = false
        this.changed()
      }
    }, 500)
  }

  private emitStatus(): void {
    this.emit('status', this.status)
  }

  async close(): Promise<void> {
    await this.watcher.close()
    this.video?.close()
  }
}
