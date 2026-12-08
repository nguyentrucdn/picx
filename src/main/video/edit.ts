import { execFile, spawn, type ChildProcess } from 'child_process'
import { link, rename, unlink, utimes, stat, access } from 'fs/promises'
import { basename, dirname, extname, join } from 'path'
import { promisify } from 'util'
import type { VideoEdit } from '@shared/types'

const TMP = '.picx-tmp'
const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false)

/** `<name>-edited.mp4`, then `-edited-2`, … — never a file that exists. */
export async function editedVideoPath(src: string): Promise<string> {
  const ext = extname(src)
  const out = ['.mp4', '.m4v'].includes(ext.toLowerCase()) ? ext : '.mov'
  for (let n = 1; ; n++) {
    const p = join(dirname(src), `${basename(src, ext)}-edited${n === 1 ? '' : `-${n}`}${out}`)
    if (!(await exists(p))) return p
  }
}

/** Only ever this module's own half-made files. */
async function removeOwnTemp(p: string): Promise<void> {
  if (p.endsWith(TMP)) await unlink(p).catch(() => undefined)
}

const round = (n: number): number => Math.max(0, Math.round(Number.isFinite(n) ? n : 0))

/** One video edit at a time, made by macOS through picx's helper. The original is only read. */
export class VideoEditor {
  private child: ChildProcess | null = null
  private busy = false
  private cancelled = false

  constructor(private helper: string | null) {}

  get available(): boolean {
    return this.helper != null
  }

  async info(path: string): Promise<{ ms: number; width: number; height: number; sound: boolean } | null> {
    if (!this.helper) return null
    const r = await promisify(execFile)(this.helper, ['--video-info', path], { timeout: 30_000 }).catch(() => null)
    const o = r && JSON.parse(r.stdout)
    return o && typeof o.ms === 'number' ? o : null
  }

  /** Save the edited part as a new file beside the original; resolves to its path, or null when cancelled. */
  async save(src: string, e: VideoEdit, progress: (done: number) => void): Promise<string | null> {
    if (!this.helper) throw new Error('Videos can only be edited on a Mac.')
    if (this.busy) throw new Error('Another video is being saved.')
    this.busy = true
    this.cancelled = false
    let tmp = ''
    try {
      const target = await editedVideoPath(src)
      tmp = target + TMP
      await removeOwnTemp(tmp)
      if (this.cancelled) return null
      await new Promise<void>((done, fail) => {
        let error = ''
        let buf = ''
        const c = spawn(this.helper!, ['--edit-video', src, tmp, String(round(e.startMs)), String(round(e.endMs)), String(round(e.turns) % 4), e.mute ? '1' : '0'])
        this.child = c
        c.stdout!.on('data', (d) => {
          buf += d
          const lines = buf.split('\n')
          buf = lines.pop()!
          for (const l of lines) {
            try {
              const m = JSON.parse(l)
              if (typeof m.progress === 'number') progress(m.progress)
              if (typeof m.error === 'string') error = m.error
            } catch {
              // not ours
            }
          }
        })
        c.on('error', fail)
        c.on('close', (code) => (code === 0 ? done() : fail(new Error(error || 'The video couldn’t be saved.'))))
      })
      if (this.cancelled) return null
      // the new video belongs with the old one in time
      const s = await stat(src)
      await utimes(tmp, s.atime, new Date(s.mtimeMs + round(e.startMs)))
      try {
        await link(tmp, target) // fails rather than replacing
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST' || (await exists(target))) throw new Error('A file with that name already exists.')
        await rename(tmp, target)
      }
      return target
    } catch (err) {
      if (this.cancelled) return null
      throw err
    } finally {
      this.child = null
      await removeOwnTemp(tmp)
      this.busy = false
    }
  }

  cancel(): void {
    this.cancelled = true
    this.child?.kill()
  }
}
