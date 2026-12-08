import { execFile, spawn, type ChildProcess } from 'child_process'
import { access, link, mkdtemp, rename, rm, stat, unlink, utimes, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, dirname, extname, join } from 'path'
import { promisify } from 'util'
import type { VideoJob } from '@shared/videoEdits'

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

const num = (n: unknown, lo: number, hi: number): number => Math.min(hi, Math.max(lo, typeof n === 'number' && Number.isFinite(n) ? n : lo))
const DAY = 86_400_000

/** A job with the files it is about. */
export interface VideoFiles {
  clips: string[]
  music: string | null
}

/** What the helper is told (native/phone-mac/video.swift), with every number in bounds. */
async function writeSpec(job: VideoJob, files: VideoFiles, out: string, temp: string): Promise<string> {
  const size = (n: number): number => Math.round(num(n, 2, 8192) / 2) * 2
  const spec = {
    out,
    temp,
    clips: await Promise.all(
      job.clips.map(async (c, i) => {
        const lut = c.lut ? join(temp, `colours-${i}`) : null
        if (lut) await writeFile(lut, c.lut!)
        return { path: files.clips[i], matrix: c.matrix.slice(0, 6).map((n) => num(n, -1e4, 1e4)), width: num(c.width, 1, 1e5), height: num(c.height, 1, 1e5), turns: Math.round(num(c.turns, 0, 3)), lut }
      })
    ),
    segments: job.segments.map((s) => ({ clip: Math.round(num(s.clip, 0, job.clips.length - 1)), start: num(s.start, 0, DAY), end: num(s.end, 0, DAY) })),
    speed: num(job.speed, 0.1, 10),
    volume: num(job.volume, 0, 2),
    fadeIn: num(job.fadeIn, 0, 60_000),
    fadeOut: num(job.fadeOut, 0, 60_000),
    music: job.music && files.music ? { path: files.music, volume: num(job.music.volume, 0, 2) } : null,
    overlays: await Promise.all(
      job.overlays.map(async (o, i) => {
        const path = join(temp, `text-${i}.png`)
        await writeFile(path, o.png)
        return { path, from: num(o.from, 0, DAY), to: num(o.to, 0, DAY) }
      })
    ),
    width: size(job.width),
    height: size(job.height),
    maxBytes: job.maxBytes == null ? null : num(job.maxBytes, 1e5, 1e12),
    keepPicture: !!job.keepPicture
  }
  const file = join(temp, 'video.json')
  await writeFile(file, JSON.stringify(spec))
  return file
}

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

  /** Make the video as a new file beside the first original; resolves to its path, or null when cancelled. */
  async save(job: VideoJob, files: VideoFiles, progress: (done: number) => void): Promise<string | null> {
    if (!this.helper) throw new Error('Videos can only be edited on a Mac.')
    if (this.busy) throw new Error('Another video is being saved.')
    this.busy = true
    this.cancelled = false
    let tmp = ''
    let temp = ''
    const src = files.clips[0]
    try {
      const target = await editedVideoPath(src)
      tmp = target + TMP
      await removeOwnTemp(tmp)
      temp = await mkdtemp(join(tmpdir(), 'picx-video-'))
      const spec = await writeSpec(job, files, tmp, temp)
      if (this.cancelled) return null
      await new Promise<void>((done, fail) => {
        let error = ''
        let buf = ''
        const c = spawn(this.helper!, ['--make-video', spec])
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
      await utimes(tmp, s.atime, new Date(s.mtimeMs + num(job.segments[0]?.start, 0, DAY)))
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
      if (temp) await rm(temp, { recursive: true, force: true }).catch(() => undefined)
      this.busy = false
    }
  }

  cancel(): void {
    this.cancelled = true
    this.child?.kill()
  }
}
