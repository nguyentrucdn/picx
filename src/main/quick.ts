import { randomUUID } from 'crypto'
import { existsSync, realpathSync } from 'fs'
import { readdir, stat } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'
import { BROWSER_PHOTO_EXT, classify, extOf } from '@shared/formats'
import type { MediaKind, QuickState } from '@shared/types'
import type { Db } from './db/db'
import { listFolders } from './library/folders'
import { getByPath } from './library/media'
import { mimeOf, type ResolvedMedia } from './mediaUrl'
import { pairFiles, type Paired } from './scan/pairing'
import type { WalkEntry } from './scan/walk'

/** Photo or video, by its name; null for any other file. */
export function mediaKind(path: string): MediaKind | null {
  const c = classify(path)
  return c && 'kind' in c ? c.kind : null
}

/** The photos and videos in a command line (argv[0] is the program). Linux may pass file:// URLs. */
export function filesFromArgs(argv: string[], cwd: string): string[] {
  const out = new Set<string>()
  for (const a of argv.slice(1)) {
    if (a.startsWith('-')) continue
    let path = a
    if (/^[a-z]{2,}:\/\//i.test(a)) {
      try {
        path = fileURLToPath(a)
      } catch {
        continue
      }
    }
    if (mediaKind(path)) out.add(resolve(cwd, path))
  }
  return [...out]
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The photos, videos and files linked to them in a folder; none when it can't be read. */
export async function directoryFiles(dir: string): Promise<WalkEntry[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const files = await Promise.all(
    entries
      .filter((e) => !e.isDirectory() && !e.name.startsWith('.') && classify(e.name))
      .map(async (e) => {
        const p = join(dir, e.name)
        const s = await stat(p).catch(() => null)
        return s?.isFile() ? { path: p, size: s.size, mtimeMs: s.mtimeMs } : null
      })
  )
  return files.filter((f) => f != null)
}

/** Photos and videos beside a file, by name, without Live Photo clips and the like (as in the library). */
export async function folderFiles(path: string, paired?: Paired): Promise<string[]> {
  const { primaries } = paired ?? pairFiles(await directoryFiles(dirname(path)))
  const out = new Set(primaries.map((p) => p.path))
  out.add(path)
  return [...out].sort((a, b) => byName.compare(basename(a), basename(b)))
}

/** The library's entry for a file, however its path is spelled. */
export function findInLibrary(db: Db, path: string): number | null {
  if (!existsSync(path)) return null
  const real = realpathSync.native(path)
  const spellings = new Set([path, real])
  // a library folder added through a link keeps the link's path
  for (const f of listFolders(db)) {
    try {
      const root = realpathSync.native(f.path)
      if (root !== f.path && real.startsWith(root)) spellings.add(f.path + real.slice(root.length))
    } catch {
      // offline
    }
  }
  for (const s of spellings)
    for (const p of [s, s.normalize('NFC'), s.normalize('NFD')]) {
      const m = getByPath(db, p)
      if (m?.status === 'ok') return m.id
    }
  return null
}

/** The files the quick window may show. It only ever knows their names and tokens, never paths. */
export class QuickFiles {
  state: QuickState | null = null
  private paths = new Map<string, string>()
  /** Photo → its Live Photo clip. */
  private live = new Map<string, string>()
  private gone = new Set<string>()
  private opens = 0

  constructor(private tmp: string) {}

  /** `state` is ready at once. One file's folder, and Live Photos, follow: resolves to whether it changed `state`. */
  async open(paths: string[]): Promise<boolean> {
    const openId = ++this.opens
    this.paths.clear()
    this.gone.clear()
    this.live.clear()
    const start = this.set(openId, paths)
    const dirs = await Promise.all([...new Set(paths.map((p) => dirname(p)))].map(async (d) => pairFiles(await directoryFiles(d))))
    const all = paths.length === 1 ? await folderFiles(paths[0], dirs[0]) : paths
    if (openId !== this.opens) return false
    for (const { companions } of dirs)
      for (const [photo, linked] of companions) {
        const clip = linked.find((c) => c.role === 'live_video')
        if (clip) this.live.set(photo, clip.path)
      }
    this.set(openId, all, start)
    return true
  }

  /** These files were deleted. */
  remove(paths: string[]): void {
    for (const p of paths) this.gone.add(p)
    if (!this.state) return
    this.state = { ...this.state, items: this.state.items.filter((i) => !this.gone.has(this.paths.get(i.token) ?? '')) }
    for (const [t, p] of this.paths) if (this.gone.has(p)) this.paths.delete(t)
  }

  pathOf(token: string): string | null {
    return this.paths.get(token) ?? null
  }

  resolve(url: string): ResolvedMedia | null {
    const [, what, token] = /^picx:\/\/quick(|live|thumb)\/([\w-]+)$/.exec(url.split('#')[0]) ?? []
    const path = token ? this.pathOf(token) : null
    if (!path) return null
    if (what === 'live') {
      const clip = this.live.get(path)
      return clip ? { file: clip, mime: mimeOf(clip) } : null
    }
    if (what === 'thumb') return mediaKind(path) === 'photo' ? { file: join(this.tmp, `${token}.webp`), mime: 'image/webp', generateFrom: path, thumb: true } : null
    if (mediaKind(path) === 'video' || BROWSER_PHOTO_EXT.includes(extOf(path))) return { file: path, mime: mimeOf(path) }
    return { file: join(this.tmp, `${token}.jpg`), mime: 'image/jpeg', generateFrom: path }
  }

  private set(openId: number, paths: string[], start?: string): string {
    const known = new Map([...this.paths].map(([t, p]) => [p, t]))
    const items = paths.filter((p) => !this.gone.has(p)).map((p) => {
      const token = known.get(p) ?? randomUUID()
      this.paths.set(token, p)
      return { token, name: basename(p), kind: mediaKind(p) ?? 'photo', live: this.live.has(p) }
    })
    this.state = { openId, items, start: start ?? items[0]?.token ?? '' }
    return this.state.start
  }
}
