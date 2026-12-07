import { execFile } from 'child_process'
import { accessSync, constants } from 'fs'
import { delimiter, join } from 'path'
import { promisify } from 'util'

const run = promisify(execFile)
const TIMEOUT = 30_000

export interface HeicDecoder {
  decodeToJpeg(src: string, dest: string): Promise<void>
}

function onPath(cmd: string): boolean {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    try {
      accessSync(join(dir, cmd), constants.X_OK)
      return true
    } catch {
      // keep looking
    }
  }
  return false
}

/** Folder holding bundled helper scripts; main sets PICX_RESOURCES when packaged. */
export function resourcesDir(): string {
  return process.env.PICX_RESOURCES ?? join(process.cwd(), 'resources')
}

let cached: HeicDecoder | null | undefined

/** HEIC decoding is delegated to the OS; null when this machine cannot decode HEIC. */
export function getHeicDecoder(): HeicDecoder | null {
  if (cached !== undefined) return cached
  if (process.platform === 'darwin') {
    cached = {
      decodeToJpeg: async (src, dest) => {
        await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', src, '--out', dest], { timeout: TIMEOUT })
      }
    }
  } else if (process.platform === 'win32') {
    const script = join(resourcesDir(), 'heic', 'wic-to-jpeg.ps1')
    cached = {
      decodeToJpeg: async (src, dest) => {
        await run(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, src, dest],
          { timeout: TIMEOUT, windowsHide: true }
        )
      }
    }
  } else {
    cached = onPath('heif-convert')
      ? {
          decodeToJpeg: async (src, dest) => {
            await run('heif-convert', ['-q', '92', src, dest], { timeout: TIMEOUT })
          }
        }
      : null
  }
  return cached
}
