import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import { isHeic } from '@shared/formats'
import sharp from './imaging'
import { makeFullRes, removeTemp, THUMB_MAX } from './thumbs/render'

const run = promisify(execFile)
const AT_ONCE = 2
let running = 0
const waiting: (() => void)[] = []

async function render(path: string, dest: string): Promise<boolean> {
  let input = path
  let temp: string | null = null
  try {
    if (isHeic(path)) {
      temp = join(tmpdir(), `picx-quick-thumb-${randomUUID()}.jpg`)
      // macOS decodes straight to a small picture, much faster than the whole photo
      if (process.platform === 'darwin') await run('sips', ['-Z', '480', '-s', 'format', 'jpeg', path, '--out', temp], { timeout: 30_000 })
      else if (!(await makeFullRes(path, temp))) return false
      input = temp
    }
    await sharp(input).autoOrient().resize({ width: THUMB_MAX, height: THUMB_MAX, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(dest)
    return true
  } catch {
    return false
  } finally {
    if (temp) await removeTemp(temp)
  }
}

/** A strip thumbnail for a file outside the library: two at a time, the latest asked for (what's on screen) first. */
export async function makeQuickThumb(path: string, dest: string): Promise<boolean> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go))
  running++
  try {
    return await render(path, dest)
  } finally {
    running--
    waiting.pop()?.()
  }
}
