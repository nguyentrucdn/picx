import { dirname, basename } from 'path'
import { classify, extOf } from '@shared/formats'
import type { CompanionRole, MediaKind } from '@shared/types'
import type { WalkEntry } from './walk'

export type Primary = WalkEntry & { kind: MediaKind }
export type Companion = WalkEntry & { role: CompanionRole }

export interface Paired {
  primaries: Primary[]
  companions: Map<string, Companion[]>
}

/** Live-photo videos above this size are treated as standalone clips. */
export const LIVE_VIDEO_MAX_BYTES = 10 * 1024 * 1024
const LIVE_PHOTO_EXT = ['.heic', '.heif', '.jpg', '.jpeg']

function stem(path: string): string {
  const b = basename(path)
  const i = b.lastIndexOf('.')
  return (i > 0 ? b.slice(0, i) : b).toLowerCase()
}

const groupKey = (path: string, s = stem(path)): string => `${dirname(path)}\u0000${s}`

/** iPhone names: four characters (IMG_, or random letters for photos saved from apps), E/O for edits, four digits. */
const IPHONE_NAME = /^([A-Z0-9_]{4})([EO]?)(\d{4})\.\w+$/i

/**
 * iPhone asset key: every file of one Photos asset shares the number (IMG_4139 original, IMG_E4139 edited render,
 * IMG_O4139.AAE edit instructions) within one folder. Null for other names.
 */
export function assetKey(path: string): string | null {
  const m = IPHONE_NAME.exec(basename(path))
  return m ? `${dirname(path)}\u0000${(m[1] + m[3]).toLowerCase()}` : null
}
const isEdited = (path: string): boolean => IPHONE_NAME.exec(basename(path))?.[2].toUpperCase() === 'E'

/** Preferred photo to own companions: HEIC/HEIF, then JPEG, then anything else. */
function rank(p: Primary): number {
  const i = LIVE_PHOTO_EXT.indexOf(extOf(p.path))
  return i === -1 ? 10 : i
}

export function pairFiles(files: WalkEntry[]): Paired {
  const photosByKey = new Map<string, Primary[]>()
  const videos: Primary[] = []
  const photos: Primary[] = []
  const raws: WalkEntry[] = []
  const aaes: WalkEntry[] = []

  for (const f of files) {
    const c = classify(f.path)
    if (!c) continue
    if ('kind' in c) {
      const p = { ...f, kind: c.kind }
      if (c.kind === 'photo') {
        photos.push(p)
        const k = groupKey(f.path)
        photosByKey.set(k, [...(photosByKey.get(k) ?? []), p])
      } else videos.push(p)
    } else if (c.role === 'raw') raws.push(f)
    else aaes.push(f)
  }

  const owner = (key: string, filter?: (p: Primary) => boolean): Primary | undefined =>
    (photosByKey.get(key) ?? []).filter((p) => !filter || filter(p)).sort((a, b) => rank(a) - rank(b))[0]

  const companions = new Map<string, Companion[]>()
  const attach = (p: Primary, c: Companion): void => {
    companions.set(p.path, [...(companions.get(p.path) ?? []), c])
  }

  // iPhone edited pairs: the edited render is the photo; the original becomes a linked file of it, and every
  // companion of either half belongs to the edit.
  const editOf = new Map<string, Primary>() // asset key -> edited primary
  for (const p of photos) {
    const k = isEdited(p.path) ? assetKey(p.path) : null
    if (k && !editOf.has(k)) editOf.set(k, p)
  }
  // Evidence that IMG_<n> and IMG_E<n> are one iPhone photo (other cameras also write IMG_<n>): the iPhone's edit
  // file for that number is there, and both carry the same capture time (copies keep it as the file date).
  const aaeKeys = new Set(aaes.map((a) => assetKey(a.path)).filter(Boolean))
  const SAME_TIME_MS = 2000
  const originals = new Map<string, Primary>() // original path -> edited primary
  for (const p of photos) {
    const k = assetKey(p.path)
    const ed = k ? editOf.get(k) : undefined
    if (ed && ed !== p && !isEdited(p.path) && aaeKeys.has(k) && Math.abs(ed.mtimeMs - p.mtimeMs) <= SAME_TIME_MS)
      originals.set(p.path, ed)
  }
  const ownerOf = (p: Primary | undefined): Primary | undefined => (p ? (originals.get(p.path) ?? p) : undefined)

  const primaries: Primary[] = photos.filter((p) => !originals.has(p.path))
  for (const [path, ed] of originals) attach(ed, { ...photos.find((p) => p.path === path)!, role: 'original' })
  for (const v of videos) {
    const own =
      extOf(v.path) === '.mov' && v.size <= LIVE_VIDEO_MAX_BYTES
        ? ownerOf(owner(groupKey(v.path), (p) => LIVE_PHOTO_EXT.includes(extOf(p.path))))
        : undefined
    if (own) attach(own, { ...v, role: 'live_video' })
    else primaries.push(v)
  }
  for (const r of raws) {
    const own = ownerOf(owner(groupKey(r.path)))
    if (own) attach(own, { ...r, role: 'raw' })
  }
  for (const a of aaes) {
    const s = stem(a.path)
    const iphone = /^([a-z0-9_]{4})o(\d{4})$/.exec(s)
    const own = ownerOf(
      owner(groupKey(a.path, s)) ??
        (s.endsWith('o') ? owner(groupKey(a.path, s.slice(0, -1))) : undefined) ??
        (iphone ? owner(groupKey(a.path, iphone[1] + iphone[2])) : undefined)
    )
    if (own) attach(own, { ...a, role: 'aae' })
  }
  return { primaries, companions }
}
