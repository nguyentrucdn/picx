import exifr from 'exifr'
import { constants } from 'fs'
import { access, link, rename, unlink } from 'fs/promises'
import { dirname, join } from 'path'
import sharp from './imaging'
import type { ExportFormat } from '@shared/types'

export const EXPORT_EXT: Record<ExportFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' }
const TMP_SUFFIX = '.picx-tmp'

const DEFAULT_QUALITY: Record<ExportFormat, number> = { jpeg: 92, png: 100, webp: 90 }

/**
 * Validate an export request from the renderer: a known format, a finite quality clamped to 1–100,
 * and a folder that is either the original's (dir null) or one the user picked in the folder dialog.
 */
export function exportRequest(
  opts: { format: ExportFormat; quality?: number; dir: string | null },
  originalDir: string,
  chosenDirs: ReadonlySet<string>
): { format: ExportFormat; quality: number; dir: string } {
  if (typeof opts?.format !== 'string' || !Object.hasOwn(EXPORT_EXT, opts.format))
    throw new Error('PICX_EXPORT_FAILED: Unknown format.')
  if (opts.dir !== null && !chosenDirs.has(opts.dir))
    throw new Error('PICX_EXPORT_FAILED: Choose the folder again.')
  const q =
    typeof opts.quality === 'number' && Number.isFinite(opts.quality)
      ? opts.quality
      : DEFAULT_QUALITY[opts.format]
  return {
    format: opts.format,
    quality: Math.min(100, Math.max(1, Math.round(q))),
    dir: opts.dir ?? originalDir
  }
}

const exists = (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false
  )

/** `<dir>/<stem>-edited.<ext>`, then `-edited-2`, `-edited-3`, … — never a file that exists. */
export async function exportTargetPath(dir: string, stem: string, ext: string): Promise<string> {
  for (let n = 1; ; n++) {
    const p = join(dir, `${stem}-edited${n === 1 ? '' : `-${n}`}.${ext}`)
    if (!(await exists(p))) return p
  }
}

const rational = (v: number): string =>
  Number.isInteger(v) ? `${v}/1` : `${Math.round(v * 10000)}/10000`
type Tags = Record<string, string>

/** Camera, date, exposure and location tags from the original, for sharp's withExif (orientation reset). */
async function exifFrom(originalPath: string): Promise<{ IFD0: Tags; IFD2?: Tags; IFD3?: Tags }> {
  const IFD0: Tags = { Orientation: '1' }
  let e: Record<string, unknown> | undefined
  try {
    e = await exifr.parse(originalPath, {
      exif: true,
      gps: true,
      translateValues: false,
      reviveValues: false
    })
  } catch {
    e = undefined
  }
  if (!e) return { IFD0 }
  const str = (k: string): string | undefined =>
    typeof e![k] === 'string' && (e![k] as string).trim() ? (e![k] as string) : undefined
  const num = (k: string): number | undefined =>
    typeof e![k] === 'number' && Number.isFinite(e![k]) ? (e![k] as number) : undefined
  const put = (into: Tags, name: string, v: string | undefined): void => {
    if (v !== undefined) into[name] = v
  }
  for (const k of ['Make', 'Model', 'Software', 'Artist', 'Copyright', 'ImageDescription'])
    put(IFD0, k, str(k))
  put(IFD0, 'DateTime', str('ModifyDate'))
  const IFD2: Tags = {}
  put(IFD2, 'DateTimeOriginal', str('DateTimeOriginal'))
  put(IFD2, 'DateTimeDigitized', str('CreateDate'))
  for (const k of ['OffsetTime', 'OffsetTimeOriginal', 'LensMake', 'LensModel'])
    put(IFD2, k, str(k))
  for (const k of ['ExposureTime', 'FNumber', 'FocalLength']) {
    const v = num(k)
    put(IFD2, k, v === undefined ? undefined : rational(v))
  }
  const iso = num('ISO')
  put(IFD2, 'ISOSpeedRatings', iso === undefined ? undefined : String(Math.round(iso)))
  const IFD3: Tags = {}
  const dms = (k: string): string | undefined => {
    const v = e![k]
    return Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number')
      ? v.map(rational).join(' ')
      : undefined
  }
  if (
    dms('GPSLatitude') &&
    dms('GPSLongitude') &&
    str('GPSLatitudeRef') &&
    str('GPSLongitudeRef')
  ) {
    IFD3.GPSLatitudeRef = str('GPSLatitudeRef')!
    IFD3.GPSLatitude = dms('GPSLatitude')!
    IFD3.GPSLongitudeRef = str('GPSLongitudeRef')!
    IFD3.GPSLongitude = dms('GPSLongitude')!
  }
  return {
    IFD0,
    ...(Object.keys(IFD2).length ? { IFD2 } : {}),
    ...(Object.keys(IFD3).length ? { IFD3 } : {})
  }
}

/** One friendly sentence. Errors from sharp/libvips carry no errno code, so their text is matched too. */
function reason(err: unknown): string {
  const code = (err as NodeJS.ErrnoException)?.code
  const msg = err instanceof Error ? err.message : String(err)
  if (
    code === 'EACCES' ||
    code === 'EPERM' ||
    code === 'EROFS' ||
    /Permission denied|Read-only file system|Operation not permitted/i.test(msg)
  )
    return 'You don’t have permission to save in that folder.'
  if (code === 'ENOSPC' || /No space left on device|disk full/i.test(msg))
    return 'There isn’t enough free disk space.'
  if (code === 'EEXIST') return 'A file with that name already exists.'
  if (code === 'ENOENT' || /No such file or directory/i.test(msg))
    return 'That folder no longer exists.'
  return msg.split('\n')[0]
}

/** Remove a temp file this module created (only ever `*.picx-tmp`). */
async function removeOwnTemp(p: string): Promise<void> {
  if (!p.endsWith(TMP_SUFFIX)) return
  await unlink(p).catch(() => undefined)
}

/**
 * Encode the rendered image (PNG bytes) to `target` in `format`, carrying the original's EXIF with
 * orientation 1 and an sRGB profile (the render is sRGB). Writes a temp file and links it into place,
 * so an existing file is never replaced and a failure leaves nothing behind.
 */
export async function writeExport(
  originalPath: string,
  bytes: Buffer | Uint8Array,
  target: string,
  format: ExportFormat,
  quality: number
): Promise<{ path: string }> {
  const tmp = target + TMP_SUFFIX
  try {
    if (await exists(target)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
    await access(dirname(target), constants.W_OK) // fail fast, with an errno code, before encoding
    let img = sharp(bytes)
      .withExif(await exifFrom(originalPath))
      .withIccProfile('srgb')
    img =
      format === 'jpeg'
        ? img.flatten({ background: '#ffffff' }).jpeg({ quality })
        : format === 'webp'
          ? img.webp({ quality })
          : img.png()
    await img.toFile(tmp)
    try {
      await link(tmp, target) // fails with EEXIST rather than replacing
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw err
      // file systems without hard links (FAT/exFAT): check, then rename
      if (await exists(target)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      await rename(tmp, target)
    }
    await removeOwnTemp(tmp)
    return { path: target }
  } catch (err) {
    await removeOwnTemp(tmp)
    throw new Error(`PICX_EXPORT_FAILED: ${reason(err)}`)
  }
}
