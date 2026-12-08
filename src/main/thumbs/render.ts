import { randomUUID } from 'crypto'
import { mkdir, rename, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import sharp from '../imaging'
import { isHeic } from '@shared/formats'
import { previewPath, thumbPath } from '../paths'
import { getHeicDecoder, type HeicDecoder } from './heic'

export type RenderResult = 'ready' | 'failed' | 'unsupported'

export const PREVIEW_MAX = 2048
export const THUMB_MAX = 320

async function writeAtomic(dest: string, write: (tmp: string) => Promise<unknown>): Promise<void> {
  await mkdir(dirname(dest), { recursive: true })
  const tmp = `${dest}.${randomUUID()}.tmp`
  try {
    await write(tmp)
    await rename(tmp, dest)
  } catch (err) {
    await rm(tmp, { force: true })
    throw err
  }
}

/** Write the preview (2048 px JPEG, oriented) from any sharp input, then the 320 px WebP thumb. */
export async function writeDerivatives(input: string | Buffer, userData: string, hash: string): Promise<void> {
  const preview = previewPath(userData, hash)
  await writeAtomic(preview, (tmp) =>
    sharp(input, { animated: false, failOn: 'error' })
      .rotate()
      .resize({ width: PREVIEW_MAX, height: PREVIEW_MAX, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85, mozjpeg: true })
      .toFile(tmp)
  )
  await writeAtomic(thumbPath(userData, hash), (tmp) =>
    sharp(preview)
      .resize({ width: THUMB_MAX, height: THUMB_MAX, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(tmp)
  )
}

export async function renderThumbAndPreview(
  srcPath: string,
  userData: string,
  hash: string,
  opts: { heicDecoder?: HeicDecoder | null } = {}
): Promise<RenderResult> {
  let input = srcPath
  let tempJpeg: string | undefined
  try {
    if (isHeic(srcPath)) {
      const decoder = opts.heicDecoder === undefined ? getHeicDecoder() : opts.heicDecoder
      if (!decoder) return 'unsupported'
      tempJpeg = join(tmpdir(), `picx-heic-${randomUUID()}.jpg`)
      try {
        await decoder.decodeToJpeg(srcPath, tempJpeg)
      } catch {
        return 'unsupported'
      }
      input = tempJpeg
    }
    await writeDerivatives(input, userData, hash)
    return 'ready'
  } catch {
    await rm(previewPath(userData, hash), { force: true })
    await rm(thumbPath(userData, hash), { force: true })
    return 'failed'
  } finally {
    if (tempJpeg) await rm(tempJpeg, { force: true })
  }
}

/** Remove a temporary picture made for decoding; anything else is refused. */
export async function removeTemp(path: string): Promise<void> {
  if (!/[\\/]picx-[\w-]+\.jpg$/.test(path) || !path.startsWith(tmpdir())) throw new Error(`not a picx temporary file: ${path}`)
  await rm(path, { force: true })
}

const fullresInflight = new Map<string, Promise<boolean>>()

/**
 * Full-resolution JPEG of a photo Chromium cannot decode (HEIC via the OS decoder, TIFF via sharp),
 * oriented, for the editor and export. Concurrent requests share one render. Returns false on failure.
 */
export function makeFullRes(srcPath: string, dest: string): Promise<boolean> {
  const running = fullresInflight.get(dest)
  if (running) return running
  const job = (async () => {
    let tempJpeg: string | undefined
    try {
      let input = srcPath
      if (isHeic(srcPath)) {
        const decoder = getHeicDecoder()
        if (!decoder) return false
        tempJpeg = join(tmpdir(), `picx-full-${randomUUID()}.jpg`)
        await decoder.decodeToJpeg(srcPath, tempJpeg)
        input = tempJpeg
      }
      await writeAtomic(dest, (tmp) => sharp(input, { failOn: 'error' }).rotate().jpeg({ quality: 95 }).toFile(tmp))
      return true
    } catch {
      return false
    } finally {
      if (tempJpeg) await rm(tempJpeg, { force: true })
      fullresInflight.delete(dest)
    }
  })()
  fullresInflight.set(dest, job)
  return job
}
