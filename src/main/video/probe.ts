import { BrowserWindow } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import type { StoredMedia } from '../library/media'
import type { ProbeTokens } from '../mediaUrl'
import { writeDerivatives, type RenderResult } from '../thumbs/render'
import { withTimeout } from '../util/timeout'

/** Longer than the page's own 15 s limit; guards against a hung or crashed probe page. */
const MAIN_TIMEOUT_MS = 20_000

interface ProbeOut {
  width?: number
  height?: number
  durationMs?: number
  dataUrl?: string
  error?: 'unsupported' | 'timeout'
}

export interface VideoProber {
  probe(path: string): Promise<{ width: number; height: number; durationMs: number } | null>
  renderThumb(item: StoredMedia): Promise<RenderResult>
  close(): void
}

/** One hidden window that loads videos through picx://probe/<token> using Chromium's own decoders. */
export function createVideoProber(tokens: ProbeTokens, userData: string): VideoProber {
  let win: BrowserWindow | null = null
  let ready: Promise<void> | null = null

  const ensure = (): Promise<void> => {
    if (win && !win.isDestroyed() && ready) return ready
    win = new BrowserWindow({
      show: false,
      paintWhenInitiallyHidden: true,
      webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false }
    })
    win.webContents.setAudioMuted(true)
    // A crashed or hung probe page is discarded and recreated on the next call.
    const dead = win
    const discard = (): void => {
      if (win === dead) reset()
    }
    win.webContents.on('render-process-gone', discard)
    win.webContents.on('unresponsive', discard)
    ready =
      is.dev && process.env['ELECTRON_RENDERER_URL']
        ? win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/video-probe.html`)
        : win.loadFile(join(__dirname, '../renderer/video-probe.html'))
    return ready
  }

  const run = async (path: string, wantFrame: boolean): Promise<ProbeOut> => {
    if (!(await withTimeout(ensure().then(() => true), MAIN_TIMEOUT_MS, false, reset))) return { error: 'timeout' }
    const token = tokens.register(path)
    try {
      const call = win!.webContents.executeJavaScript(
        `window.probe(${JSON.stringify(`picx://probe/${token}`)}, ${wantFrame})`
      ) as Promise<ProbeOut>
      return await withTimeout(call, MAIN_TIMEOUT_MS, { error: 'timeout' }, reset)
    } finally {
      tokens.release(token)
    }
  }

  function reset(): void {
    if (win && !win.isDestroyed()) win.destroy()
    win = null
    ready = null
  }

  return {
    async probe(path) {
      const r = await run(path, false)
      return r.error ? null : { width: r.width!, height: r.height!, durationMs: r.durationMs! }
    },
    async renderThumb(item) {
      const r = await run(item.path, true)
      if (r.error === 'unsupported') return 'unsupported'
      if (r.error || !r.dataUrl) return 'failed'
      try {
        const buf = Buffer.from(r.dataUrl.slice(r.dataUrl.indexOf(',') + 1), 'base64')
        await writeDerivatives(buf, userData, item.contentHash)
        return 'ready'
      } catch {
        return 'failed'
      }
    },
    close: reset
  }
}
