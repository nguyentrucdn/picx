import exifr from 'exifr'
import sharp from '../imaging'

export interface PhotoMeta {
  takenAt: number
  width?: number
  height?: number
  orientation?: number
  cameraMake?: string
  cameraModel?: string
  lat?: number
  lon?: number
}

/** Parse an EXIF 'YYYY:MM:DD HH:MM:SS' string as local time. */
export function parseExifDate(v: unknown): number | undefined {
  if (v instanceof Date && !isNaN(v.getTime())) return v.getTime()
  if (typeof v !== 'string') return undefined
  const m = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(v.trim())
  if (!m) return undefined
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number)
  if (y < 1900 || mo < 1 || mo > 12) return undefined
  return new Date(y, mo - 1, d, h, mi, s).getTime()
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && isFinite(v) ? v : undefined)

export async function readPhotoMeta(path: string, mtimeMs: number): Promise<PhotoMeta> {
  try {
    const out: PhotoMeta = { takenAt: mtimeMs }
    let exif: Record<string, unknown> | undefined
    try {
      exif = await exifr.parse(path, {
        tiff: true,
        exif: true,
        gps: true,
        translateValues: false,
        reviveValues: false
      })
    } catch {
      exif = undefined
    }
    if (exif) {
      out.takenAt = parseExifDate(exif.DateTimeOriginal) ?? parseExifDate(exif.CreateDate) ?? mtimeMs
      out.cameraMake = str(exif.Make)
      out.cameraModel = str(exif.Model)
      out.orientation = num(exif.Orientation)
      out.lat = num(exif.latitude)
      out.lon = num(exif.longitude)
    }
    let w: number | undefined
    let h: number | undefined
    try {
      const md = await sharp(path).metadata()
      w = md.width
      h = md.height
    } catch {
      w = num(exif?.ExifImageWidth) ?? num(exif?.ImageWidth)
      h = num(exif?.ExifImageHeight) ?? num(exif?.ImageHeight)
    }
    if (w && h) {
      const swap = out.orientation != null && out.orientation >= 5 && out.orientation <= 8
      out.width = swap ? h : w
      out.height = swap ? w : h
    }
    if (!exif && !w) return { takenAt: mtimeMs }
    for (const k of Object.keys(out) as (keyof PhotoMeta)[]) if (out[k] === undefined) delete out[k]
    return out
  } catch {
    return { takenAt: mtimeMs }
  }
}
