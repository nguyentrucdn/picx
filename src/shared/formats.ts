import type { MediaKind } from './types'

export const PHOTO_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.gif', '.tif', '.tiff']
export const VIDEO_EXT = ['.mp4', '.mov', '.m4v', '.webm', '.mkv']
export const RAW_EXT = ['.cr2', '.cr3', '.nef', '.arw', '.dng', '.raf', '.orf', '.rw2']
/** Photo formats Chromium can display directly. */
export const BROWSER_PHOTO_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif']

export type Classification = { kind: MediaKind } | { role: 'raw' | 'aae' }

export function extOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? ''
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i).toLowerCase() : ''
}

export function classify(path: string): Classification | null {
  const ext = extOf(path)
  if (PHOTO_EXT.includes(ext)) return { kind: 'photo' }
  if (VIDEO_EXT.includes(ext)) return { kind: 'video' }
  if (RAW_EXT.includes(ext)) return { role: 'raw' }
  if (ext === '.aae') return { role: 'aae' }
  return null
}

export function isHeic(path: string): boolean {
  const ext = extOf(path)
  return ext === '.heic' || ext === '.heif'
}
