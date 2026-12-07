import { EventEmitter } from 'events'
import type { AnalysisMode, AnalysisScope, AnalysisStatus } from '@shared/types'
import type { Db } from './db/db'
import { groupMemberIds } from './library/groups'
import type { EngineEvent } from './engine/supervisor'

export interface SupervisorLike extends EventEmitter {
  available: boolean
  call(method: string, params?: Record<string, unknown>): Promise<unknown>
  callIfRunning(method: string, params?: Record<string, unknown>): Promise<unknown>
}

interface Options {
  /** Whether background runs (after launch, after new thumbnails) are allowed. */
  autoEnabled?: () => boolean
  activityQuietMs?: number
  startDelayMs?: number
  drainDebounceMs?: number
}

/**
 * Schedules engine work: a background library run after launch and after new thumbnails, user-triggered
 * runs on any scope, auto-pausing background runs while the user is active. Events: 'status', 'groupsChanged'.
 */
export class AnalysisService extends EventEmitter {
  private state: AnalysisStatus['state'] = 'idle'
  private phase: AnalysisStatus['phase'] = null
  private done = 0
  private total = 0
  private foreground = false
  private userPaused = false
  private activityPaused = false
  private timers = new Set<NodeJS.Timeout>()
  private quietTimer: NodeJS.Timeout | null = null
  private drainTimer: NodeJS.Timeout | null = null
  private o: Required<Options>

  constructor(
    private db: Db,
    private sup: SupervisorLike,
    opts: Options = {}
  ) {
    super()
    this.o = { autoEnabled: () => true, activityQuietMs: 3000, startDelayMs: 10_000, drainDebounceMs: 5000, ...opts }
    sup.on('event', (e: EngineEvent) => this.onEngineEvent(e))
    sup.on('exit', () => {
      if (this.state !== 'idle') this.set({ state: 'idle', phase: null })
    })
    sup.on('unavailable', () => this.set({ state: 'idle', phase: null }))
  }

  get status(): AnalysisStatus {
    return {
      available: this.sup.available,
      state: this.state,
      phase: this.phase,
      done: this.done,
      total: this.total,
      foreground: this.foreground
    }
  }

  start(): void {
    this.later(() => {
      if (this.o.autoEnabled()) void this.analyze({ kind: 'library' }, 'auto', false)
    }, this.o.startDelayMs)
  }

  onThumbsDrained(): void {
    if (!this.o.autoEnabled()) return
    if (this.drainTimer) clearTimeout(this.drainTimer)
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null
      void this.analyze({ kind: 'library' }, 'auto', false)
    }, this.o.drainDebounceMs)
  }

  async analyze(scope: AnalysisScope, mode: AnalysisMode, foreground = true): Promise<void> {
    if (!this.sup.available) return this.emitStatus()
    const ids = this.resolve(scope)
    // A regroup is quick and runs between photos of a running job; it must not turn a background
    // run into a foreground one (which would stop it from pausing while the user is busy).
    if (foreground && mode !== 'regroup') {
      this.foreground = true
      if (this.activityPaused && !this.userPaused) await this.resumeEngine()
    } else if (this.state === 'idle') this.foreground = false
    if (this.state === 'idle') this.set({ state: this.userPaused ? 'paused' : 'running', phase: null, done: 0, total: 0 })
    // The engine may be a fresh process that never heard of the user's pause: tell it first.
    if (this.userPaused) await this.sup.call('pause').catch(() => undefined)
    await this.sup.call('analyze', { ids, mode, foreground }).catch(() => undefined)
  }

  async pause(): Promise<void> {
    this.userPaused = true
    await this.sup.callIfRunning('pause').catch(() => undefined)
    if (this.state === 'running') this.set({ state: 'paused' })
  }

  async resume(): Promise<void> {
    this.userPaused = false
    this.activityPaused = false
    await this.resumeEngine()
  }

  async cancel(): Promise<void> {
    this.userPaused = false
    this.activityPaused = false
    await this.sup.callIfRunning('cancel').catch(() => undefined)
    await this.sup.callIfRunning('resume').catch(() => undefined)
    this.set({ state: 'idle', phase: null })
  }

  /** The user is scrolling/editing: pause background work until things are quiet again. */
  reportActivity(): void {
    if (this.state === 'idle' || this.foreground || this.userPaused) return
    if (!this.activityPaused) {
      this.activityPaused = true
      void this.sup.callIfRunning('pause').catch(() => undefined)
    }
    if (this.quietTimer) clearTimeout(this.quietTimer)
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null
      if (this.activityPaused && !this.userPaused) {
        this.activityPaused = false
        void this.resumeEngine()
      }
    }, this.o.activityQuietMs)
  }

  dispose(): void {
    for (const t of this.timers) clearTimeout(t)
    if (this.quietTimer) clearTimeout(this.quietTimer)
    if (this.drainTimer) clearTimeout(this.drainTimer)
  }

  private async resumeEngine(): Promise<void> {
    this.activityPaused = false
    await this.sup.callIfRunning('resume').catch(() => undefined)
    if (this.state === 'paused') this.set({ state: 'running' })
  }

  private resolve(scope: AnalysisScope): number[] | null {
    const photos = (sql: string, ...p: number[]): number[] =>
      (this.db.prepare(sql).all(...p) as { id: number }[]).map((r) => r.id)
    switch (scope.kind) {
      case 'library':
        return null
      case 'folder':
        return photos("SELECT id FROM media WHERE folder_id = ? AND kind = 'photo' ORDER BY id", scope.id)
      case 'album':
        return photos(
          "SELECT m.id FROM album_items ai JOIN media m ON m.id = ai.media_id WHERE ai.album_id = ? AND m.kind = 'photo' ORDER BY m.id",
          scope.id
        )
      case 'ids':
        return [...scope.ids]
      case 'group':
        return groupMemberIds(this.db, scope.id)
    }
  }

  private onEngineEvent(e: EngineEvent): void {
    if (e.event === 'progress') {
      this.set({
        state: this.userPaused || this.activityPaused ? 'paused' : 'running',
        phase: e.phase ?? null,
        done: e.done ?? 0,
        total: e.total ?? 0
      })
    } else if (e.event === 'groups') {
      this.set({ state: 'idle', phase: null })
      this.foreground = false
      this.emit('groupsChanged')
    } else if (e.event === 'idle') this.set({ state: 'idle', phase: null })
  }

  private set(p: Partial<{ state: AnalysisStatus['state']; phase: AnalysisStatus['phase']; done: number; total: number }>): void {
    if (p.state !== undefined) this.state = p.state
    if (p.phase !== undefined) this.phase = p.phase
    if (p.done !== undefined) this.done = p.done
    if (p.total !== undefined) this.total = p.total
    this.emitStatus()
  }

  private emitStatus(): void {
    this.emit('status', this.status)
  }

  private later(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timers.delete(t)
      fn()
    }, ms)
    this.timers.add(t)
  }
}
