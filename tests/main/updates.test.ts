import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { canSelfUpdate, UpdateService, type UpdaterLike } from '../../src/main/updates'

type Listener = (...a: unknown[]) => void
function fakeUpdater(result: () => Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string } } | null>) {
  const on: Record<string, Listener[]> = {}
  const u = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn(result),
    downloadUpdate: vi.fn(async () => {
      for (const cb of on['download-progress'] ?? []) cb({ percent: 50 })
      for (const cb of on['update-downloaded'] ?? []) cb({ version: '2.0.0' })
      return []
    }),
    quitAndInstall: vi.fn(),
    emit: (e: string, ...a: unknown[]) => (on[e] ?? []).forEach((cb) => cb(...a)),
    on: (e: string, cb: Listener) => {
      ;(on[e] ??= []).push(cb)
      return u
    }
  }
  return u
}
const available = async () => ({ isUpdateAvailable: true, updateInfo: { version: '2.0.0' } })
const HOUR = 3600_000

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('UpdateService', () => {
  test('when automatic checks are off, the updater is never called', async () => {
    const u = fakeUpdater(available)
    const s = new UpdateService(u as unknown as UpdaterLike, { enabled: () => false, canSelfUpdate: true, version: '1.0.0' })
    s.start()
    await vi.advanceTimersByTimeAsync(72 * HOUR)
    expect(u.checkForUpdates).not.toHaveBeenCalled()
    expect(u.autoDownload).toBe(false) // never downloads on its own
    s.stop()
  })

  test('checks 10 s after start and then daily', async () => {
    const u = fakeUpdater(async () => ({ isUpdateAvailable: false, updateInfo: { version: '1.0.0' } }))
    const s = new UpdateService(u as unknown as UpdaterLike, { enabled: () => true, canSelfUpdate: true, version: '1.0.0' })
    s.start()
    await vi.advanceTimersByTimeAsync(9_000)
    expect(u.checkForUpdates).toHaveBeenCalledTimes(0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(s.state).toEqual({ state: 'none' })
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(u.checkForUpdates).toHaveBeenCalledTimes(2)
    s.stop()
  })

  test('a failed check is reported quietly and retried at the next interval', async () => {
    let fail = true
    const u = fakeUpdater(async () => {
      if (fail) throw new Error('net::ERR_INTERNET_DISCONNECTED')
      return { isUpdateAvailable: true, updateInfo: { version: '2.0.0' } }
    })
    const s = new UpdateService(u as unknown as UpdaterLike, { enabled: () => true, canSelfUpdate: true, version: '1.0.0' })
    const seen: string[] = []
    s.on('status', (st) => seen.push(st.state))
    s.start()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s.state).toEqual({ state: 'error', message: 'Couldn’t check for updates.' })
    fail = false
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(s.state).toMatchObject({ state: 'available', version: '2.0.0', manual: false })
    expect(seen).toEqual(['checking', 'error', 'checking', 'available'])
    s.stop()
  })

  test('downloads only when asked, then installs on request', async () => {
    const u = fakeUpdater(available)
    const s = new UpdateService(u as unknown as UpdaterLike, { enabled: () => false, canSelfUpdate: true, version: '1.0.0' })
    await s.check(true) // the user pressed "Check now"
    expect(u.downloadUpdate).not.toHaveBeenCalled()
    await s.download()
    expect(s.state).toEqual({ state: 'ready', version: '2.0.0' })
    s.install()
    expect(u.quitAndInstall).toHaveBeenCalled()
  })

  test('builds that cannot update themselves point to the release page', async () => {
    const u = fakeUpdater(available)
    const s = new UpdateService(u as unknown as UpdaterLike, { enabled: () => true, canSelfUpdate: false, version: '1.0.0' })
    await s.check(true)
    expect(s.state).toEqual({
      state: 'available',
      version: '2.0.0',
      manual: true,
      url: 'https://github.com/nguyentrucdn/picx/releases/tag/v2.0.0'
    })
    await s.download()
    expect(u.downloadUpdate).not.toHaveBeenCalled()
  })

  test('an unsigned macOS build falls back to the release page when the download is refused', async () => {
    const u = fakeUpdater(available)
    u.downloadUpdate.mockRejectedValueOnce(new Error('Could not get code signature for running application'))
    const s = new UpdateService(u as unknown as UpdaterLike, { enabled: () => true, canSelfUpdate: true, version: '1.0.0' })
    await s.check(true)
    await s.download()
    expect(s.state).toMatchObject({ state: 'available', manual: true })
  })
})

describe('canSelfUpdate', () => {
  test('macOS only when the build is signed and notarized (flag set by the release workflow)', () => {
    expect(canSelfUpdate({ packaged: true, platform: 'darwin', appImage: false, selfUpdateFlag: true })).toBe(true)
    expect(canSelfUpdate({ packaged: true, platform: 'darwin', appImage: false, selfUpdateFlag: false })).toBe(false)
  })
  test('Windows installer and Linux AppImage yes; .deb and dev builds no', () => {
    expect(canSelfUpdate({ packaged: true, platform: 'win32', appImage: false, selfUpdateFlag: false })).toBe(true)
    expect(canSelfUpdate({ packaged: true, platform: 'linux', appImage: true, selfUpdateFlag: false })).toBe(true)
    expect(canSelfUpdate({ packaged: true, platform: 'linux', appImage: false, selfUpdateFlag: false })).toBe(false)
    expect(canSelfUpdate({ packaged: false, platform: 'win32', appImage: false, selfUpdateFlag: true })).toBe(false)
  })
})

describe('install failures', () => {
  test('an error after Restart to update falls back to the release page', async () => {
    const u = fakeUpdater(available)
    u.quitAndInstall.mockImplementation(() => u.emit('error', new Error('Code signature at URL … did not pass validation')))
    const s = new UpdateService(u as unknown as UpdaterLike, { enabled: () => true, canSelfUpdate: true, version: '1.0.0' })
    await s.check(true)
    await s.download()
    s.install()
    expect(s.state).toEqual({ state: 'available', version: '2.0.0', manual: true, url: 'https://github.com/nguyentrucdn/picx/releases/tag/v2.0.0' })
  })

  test('updater errors while idle or checking do not change the state machine', async () => {
    const u = fakeUpdater(available)
    const s = new UpdateService(u as unknown as UpdaterLike, { enabled: () => true, canSelfUpdate: true, version: '1.0.0' })
    u.emit('error', new Error('net'))
    expect(s.state).toEqual({ state: 'idle' })
  })
})
