import { execFile } from 'child_process'
import { app, shell } from 'electron'
import { resolve } from 'path'
import { promisify } from 'util'
import type { DefaultViewer } from '@shared/types'
import { mediaKind } from './quick'

const run = promisify(execFile)

/** Show a file in another app: never "the default one", which may be picx itself. */
export async function openElsewhere(path: string): Promise<void> {
  if (process.platform === 'darwin') await run('open', ['-a', mediaKind(path) === 'video' ? 'QuickTime Player' : 'Preview', path])
  // Windows' "Open with" chooser. It takes everything after the space as the path, unquoted.
  else if (process.platform === 'win32') execFile('rundll32.exe', [`shell32.dll,OpenAs_RunDLL ${path}`], { windowsVerbatimArguments: true }, () => undefined)
  else shell.showItemInFolder(path)
}

/** macOS: whether picx opens photos and videos, after asking macOS to make it so (`set`). Elsewhere, or in development, null. */
export async function defaultViewer(helper: string | null, set?: 'photos' | 'videos'): Promise<DefaultViewer> {
  if (process.platform === 'win32' && set) await shell.openExternal('ms-settings:defaultapps')
  if (process.platform !== 'darwin' || !app.isPackaged || !helper) return null
  try {
    // macOS may ask the user to confirm
    const { stdout } = await run(helper, ['--default-viewer', resolve(process.execPath, '../../..'), ...(set ? [set] : [])], { timeout: 180_000 })
    const r = JSON.parse(stdout) as { photos: unknown; videos: unknown }
    return { photos: r.photos === true, videos: r.videos === true }
  } catch {
    return null
  }
}
