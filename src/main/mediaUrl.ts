import { randomUUID } from 'crypto'
import { BROWSER_PHOTO_EXT, extOf } from '@shared/formats'
import type { Db } from './db/db'
import { getById } from './library/media'
import { getEdits } from './library/edits'
import { editedPreviewPath, editedThumbPath, fullresPath, previewPath, thumbPath } from './paths'

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
  '.flac': 'audio/flac'
}

export const mimeOf = (path: string): string => MIME[extOf(path)] ?? 'application/octet-stream'

/** Short-lived tokens that let the hidden video-probe window read a file not yet in the DB. */
export class ProbeTokens {
  private map = new Map<string, string>()
  register(path: string): string {
    const t = randomUUID()
    this.map.set(t, path)
    return t
  }
  release(token: string): void {
    this.map.delete(token)
  }
  get(token: string): string | undefined {
    return this.map.get(token)
  }
}

/** Map a picx:// URL to a file on disk. URLs only ever carry ids or probe tokens, never paths. */
export interface ResolvedMedia {
  file: string
  mime: string
  /** Served when `file` does not exist (e.g. edited derivative not rendered yet). */
  fallback?: { file: string; mime: string }
  /** `file` is a cache entry made on demand from this original (full-resolution JPEG). */
  generateFrom?: string
  /** … as a small thumbnail instead. */
  thumb?: boolean
}

export function resolveMediaUrl(db: Db, userData: string, url: string, tokens?: ProbeTokens): ResolvedMedia | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'picx:') return null
  const arg = decodeURIComponent(u.pathname.replace(/^\/+/, ''))
  if (u.hostname === 'probe') {
    const file = tokens?.get(arg)
    return file ? { file, mime: mimeOf(file) } : null
  }
  if (!/^\d+$/.test(arg)) return null
  const m = getById(db, Number(arg))
  if (!m) return null
  const wantEdited = u.searchParams.get('edited') !== '0'
  const edits = wantEdited && (u.hostname === 'thumb' || u.hostname === 'preview') ? getEdits(db, m.id) : null
  switch (u.hostname) {
    case 'thumb': {
      const plain = { file: thumbPath(userData, m.contentHash), mime: 'image/webp' }
      return edits ? { file: editedThumbPath(userData, m.contentHash, edits.version), mime: 'image/webp', fallback: plain } : plain
    }
    case 'preview': {
      const plain = { file: previewPath(userData, m.contentHash), mime: 'image/jpeg' }
      return edits ? { file: editedPreviewPath(userData, m.contentHash, edits.version), mime: 'image/jpeg', fallback: plain } : plain
    }
    case 'live': {
      const c = db.prepare("SELECT path FROM companions WHERE media_id = ? AND role = 'live_video' ORDER BY path LIMIT 1").get(m.id) as { path: string } | undefined
      return c ? { file: c.path, mime: mimeOf(c.path) } : null
    }
    case 'original':
      return { file: m.path, mime: mimeOf(m.path) }
    case 'fullres':
      return BROWSER_PHOTO_EXT.includes(extOf(m.path))
        ? { file: m.path, mime: mimeOf(m.path) }
        : { file: fullresPath(userData, m.contentHash), mime: 'image/jpeg', generateFrom: m.path }
    default:
      return null
  }
}
