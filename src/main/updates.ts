import { EventEmitter } from 'events'
import type { UpdateState } from '@shared/types'

/** The part of electron-updater's autoUpdater this service uses (injected so tests need no network). */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<{ isUpdateAvailable?: boolean; updateInfo: { version: string } } | null>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(): void
  on(event: 'download-progress', cb: (p: { percent: number }) => void): unknown
  on(event: 'update-downloaded', cb: (info: { version: string }) => void): unknown
  on(event: 'error', cb: (err: Error) => void): unknown
}

/**
 * Whether this build can replace itself. macOS needs a signed and notarized build (the release
 * workflow sets `picxSelfUpdate` in package.json only then; the signature is otherwise checked only
 * at install time). Linux only as an AppImage; Windows (NSIS) always; never in development.
 */
export function canSelfUpdate(b: { packaged: boolean; platform: string; appImage: boolean; selfUpdateFlag: boolean }): boolean {
  if (!b.packaged) return false
  if (b.platform === 'darwin') return b.selfUpdateFlag
  if (b.platform === 'linux') return b.appImage
  return true
}

export const RELEASES = 'https://github.com/nguyentrucdn/picx/releases'
const FIRST_CHECK_MS = 10_000
const INTERVAL_MS = 24 * 3600_000

/**
 * Update checks (§5.1: the only network call; can be turned off). Never downloads or installs on its
 * own: "Download" and "Restart to update" are user actions. Builds that cannot replace themselves
 * (unsigned macOS, .deb, dev) offer the release page instead.
 */
export class UpdateService extends EventEmitter {
  state: UpdateState = { state: 'idle' }
  private timers: NodeJS.Timeout[] = []
  private manualOnly: boolean

  constructor(
    private updater: UpdaterLike,
    private opts: { enabled(): boolean; canSelfUpdate: boolean; version: string }
  ) {
    super()
    this.manualOnly = !opts.canSelfUpdate
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.on('download-progress', (p) => {
      if (this.state.state === 'downloading') this.set({ ...this.state, percent: Math.round(p.percent) })
    })
    updater.on('update-downloaded', (info) => this.set({ state: 'ready', version: info.version }))
    // Installing can still fail (e.g. signature validation on macOS): offer the release page instead.
    updater.on('error', () => {
      if (this.state.state === 'ready') {
        this.manualOnly = true
        this.set(this.availableState(this.state.version))
      }
    })
  }

  override on(event: 'status', cb: (s: UpdateState) => void): this {
    return super.on(event, cb)
  }

  private set(s: UpdateState): void {
    this.state = s
    this.emit('status', s)
  }

  start(): void {
    const tick = (): void => void this.check(false)
    this.timers.push(setTimeout(tick, FIRST_CHECK_MS), setInterval(tick, INTERVAL_MS))
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
  }

  /** `manual` = the user pressed "Check now" (allowed even with automatic checks off). */
  async check(manual: boolean): Promise<void> {
    if (!manual && !this.opts.enabled()) return
    if (['checking', 'downloading', 'ready'].includes(this.state.state)) return
    this.set({ state: 'checking' })
    try {
      const r = await this.updater.checkForUpdates()
      const version = r?.updateInfo.version
      const newer = !!r && (r.isUpdateAvailable ?? (version !== undefined && version !== this.opts.version))
      this.set(newer && version ? this.availableState(version) : { state: 'none' })
    } catch {
      this.set({ state: 'error', message: 'Couldn’t check for updates.' })
    }
  }

  private availableState(version: string): UpdateState {
    return this.manualOnly
      ? { state: 'available', version, manual: true, url: `${RELEASES}/tag/v${version}` }
      : { state: 'available', version, manual: false }
  }

  async download(): Promise<void> {
    const s = this.state
    if (s.state !== 'available' || s.manual) return
    this.set({ state: 'downloading', version: s.version, percent: 0 })
    try {
      await this.updater.downloadUpdate()
      if (this.state.state === 'downloading') this.set({ state: 'ready', version: s.version })
    } catch (err) {
      if (/code signature|signature|not signed/i.test(err instanceof Error ? err.message : String(err))) {
        this.manualOnly = true // unsigned macOS build: it can't replace itself
        this.set(this.availableState(s.version))
      } else this.set({ state: 'error', message: 'The update couldn’t be downloaded.' })
    }
  }

  install(): void {
    if (this.state.state !== 'ready') return
    try {
      this.updater.quitAndInstall()
    } catch {
      this.manualOnly = true
      this.set(this.availableState(this.state.version))
    }
  }
}
