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

  const primaries: Primary[] = [...photos]
  for (const v of videos) {
    const own =
      extOf(v.path) === '.mov' && v.size <= LIVE_VIDEO_MAX_BYTES
        ? owner(groupKey(v.path), (p) => LIVE_PHOTO_EXT.includes(extOf(p.path)))
        : undefined
    if (own) attach(own, { ...v, role: 'live_video' })
    else primaries.push(v)
  }
  for (const r of raws) {
    const own = owner(groupKey(r.path))
    if (own) attach(own, { ...r, role: 'raw' })
  }
  for (const a of aaes) {
    const s = stem(a.path)
    const own = owner(groupKey(a.path, s)) ?? (s.endsWith('o') ? owner(groupKey(a.path, s.slice(0, -1))) : undefined)
    if (own) attach(own, { ...a, role: 'aae' })
  }
  return { primaries, companions }
}
