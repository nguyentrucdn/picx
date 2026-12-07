import { rm } from 'fs/promises'
import { basename, dirname, extname, join } from 'path'
import { classify } from '@shared/formats'
import type { PhoneKind } from '@shared/types'
import type { CatalogFile } from './protocol'

/** Archive subfolder for a capture time: the local month, `YYYY-MM`. */
export function monthFolder(capturedMs: number): string {
  const d = new Date(capturedMs)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Where a file is written while it is copied: hidden (the scanner and watcher skip dot files) and next to its final name. */
export function partPath(finalPath: string): string {
  return join(dirname(finalPath), `.${basename(finalPath)}.picx-part`)
}

/** Remove one of picx’s own half-copied files; refuses any other path, so it can never touch a photo. */
export async function removeOwnPart(path: string): Promise<void> {
  const b = basename(path)
  if (!(b.startsWith('.') && b.endsWith('.picx-part'))) throw new Error(`not a picx part file: ${path}`)
  await rm(path, { force: true })
}

/** `name`, or `name (2).ext`, `name (3).ext`, … — the first that `taken` does not claim. Never overwrite. */
export function freeName(name: string, taken: (name: string) => boolean): string {
  if (!taken(name)) return name
  const ext = extname(name)
  const base = ext ? name.slice(0, -ext.length) : name
  for (let i = 2; ; i++) {
    const n = `${base} (${i})${ext}`
    if (!taken(n)) return n
  }
}

/** One phone item: every file of one Photos asset (edited render, original, Live videos, AAE files). */
export interface Asset {
  folder: string
  /** The iPhone asset number (`4139`), or the file name for other names. */
  asset: string
  files: CatalogFile[]
  /** The file shown in picx: the edited photo, else a photo, else a video. */
  primary: CatalogFile
  /** Earliest capture time of its files. */
  captured: number
  /** Total size of its files. */
  total: number
}

const IPHONE = /^([A-Z0-9_]{4})([EO]?)(\d{4})\.\w+$/i

function rank(name: string): number {
  const c = classify(name)
  const edited = IPHONE.exec(name)?.[2].toUpperCase() === 'E'
  if (c && 'kind' in c && c.kind === 'photo') return edited ? 0 : 1
  if (c && 'kind' in c) return edited ? 2 : 3
  return 9
}

/** An Android file worth copying: a photo or video, not hidden (thumbnails, `.trashed-…` files in the phone's own trash). */
export function isPhonePhoto(f: { folder: string; name: string }): boolean {
  return classify(f.name) != null && ![...f.folder.split('/'), f.name].some((part) => part.startsWith('.'))
}

/** iPhone files that share a number are one photo; on Android such names are a coincidence, so every file stands alone. */
export function groupAssets(files: CatalogFile[], kind: PhoneKind = 'iphone'): Asset[] {
  const groups = new Map<string, { folder: string; asset: string; files: CatalogFile[] }>()
  for (const f of files) {
    const m = kind === 'iphone' ? IPHONE.exec(f.name) : null
    const asset = !m ? f.name : /^IMG_$/i.test(m[1]) ? m[3] : m[1] + m[3]
    const k = `${f.folder}\u0000${asset}`
    const g = groups.get(k) ?? { folder: f.folder, asset, files: [] }
    g.files.push(f)
    groups.set(k, g)
  }
  return [...groups.values()].map((g) => {
    const primary = [...g.files].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))[0]
    return {
      ...g,
      primary,
      captured: Math.min(...g.files.map((f) => f.captured)),
      total: g.files.reduce((s, f) => s + f.size, 0)
    }
  })
}
