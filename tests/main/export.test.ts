import exifr from 'exifr'
import { chmod, mkdir, readdir, writeFile } from 'fs/promises'
import { join } from 'path'
import sharp from 'sharp'
import { afterEach, describe, expect, test } from 'vitest'
import { exportRequest, exportTargetPath, writeExport } from '../../src/main/export'
import { makeJpeg, tmpDir } from '../fixtures/make'

const png = (w: number, h: number): Promise<Buffer> =>
  sharp({ create: { width: w, height: h, channels: 4, background: { r: 200, g: 120, b: 40, alpha: 1 } } }).png().toBuffer()

let locked: string | null = null
afterEach(async () => {
  if (locked) await chmod(locked, 0o755)
  locked = null
})

describe('exportTargetPath', () => {
  test('never returns an existing file', async () => {
    const dir = await tmpDir()
    expect(await exportTargetPath(dir, 'IMG_1', 'jpg')).toBe(join(dir, 'IMG_1-edited.jpg'))
    await writeFile(join(dir, 'IMG_1-edited.jpg'), 'x')
    expect(await exportTargetPath(dir, 'IMG_1', 'jpg')).toBe(join(dir, 'IMG_1-edited-2.jpg'))
    await writeFile(join(dir, 'IMG_1-edited-2.jpg'), 'x')
    expect(await exportTargetPath(dir, 'IMG_1', 'jpg')).toBe(join(dir, 'IMG_1-edited-3.jpg'))
  })
})

describe('writeExport', () => {
  test('JPEG keeps camera EXIF, resets orientation and is sRGB-tagged', async () => {
    const dir = await tmpDir()
    const orig = await makeJpeg(join(dir, 'orig.jpg'), {
      exif: { Make: 'Canon', Model: 'EOS R5', DateTimeOriginal: '2024:05:06 07:08:09', Orientation: 6 }
    })
    const target = join(dir, 'orig-edited.jpg')
    const r = await writeExport(orig, await png(30, 20), target, 'jpeg', 92)
    expect(r.path).toBe(target)
    const m = await sharp(target).metadata()
    expect([m.format, m.width, m.height, m.orientation ?? 1]).toEqual(['jpeg', 30, 20, 1])
    expect(m.icc).toBeTruthy()
    const e = await exifr.parse(target)
    expect(e.Make).toBe('Canon')
    expect(e.Model).toBe('EOS R5')
    expect(e.DateTimeOriginal).toBeInstanceOf(Date)
    expect((e.DateTimeOriginal as Date).getFullYear()).toBe(2024)
    expect((await readdir(dir)).sort()).toEqual(['orig-edited.jpg', 'orig.jpg'])
  })

  test('exposure settings and location survive', async () => {
    const dir = await tmpDir()
    const orig = join(dir, 'gps.jpg')
    await sharp({ create: { width: 20, height: 10, channels: 3, background: '#777' } })
      .withExif({
        IFD2: { ExposureTime: '1/125', FNumber: '28/10', ISOSpeedRatings: '400', FocalLength: '50/1' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 46/1 3000/100', GPSLongitudeRef: 'W', GPSLongitude: '122/1 25/1 1200/100' }
      })
      .jpeg()
      .toFile(orig)
    const target = join(dir, 'gps-edited.jpg')
    await writeExport(orig, await png(20, 10), target, 'jpeg', 92)
    const e = await exifr.parse(target)
    expect(e.ExposureTime).toBeCloseTo(0.008, 4)
    expect(e.FNumber).toBeCloseTo(2.8, 4)
    expect(e.ISO).toBe(400)
    expect(e.FocalLength).toBe(50)
    expect(e.latitude).toBeCloseTo(37.775, 4)
    expect(e.longitude).toBeCloseTo(-122.42, 4)
  })

  test('PNG and WebP outputs', async () => {
    const dir = await tmpDir()
    const orig = await makeJpeg(join(dir, 'o.jpg'))
    await writeExport(orig, await png(16, 12), join(dir, 'o-edited.png'), 'png', 100)
    await writeExport(orig, await png(16, 12), join(dir, 'o-edited.webp'), 'webp', 90)
    expect((await sharp(join(dir, 'o-edited.png')).metadata()).format).toBe('png')
    expect((await sharp(join(dir, 'o-edited.webp')).metadata()).format).toBe('webp')
  })

  test('refuses to overwrite an existing file', async () => {
    const dir = await tmpDir()
    const orig = await makeJpeg(join(dir, 'o.jpg'))
    await writeFile(join(dir, 'taken.jpg'), 'keep me')
    await expect(writeExport(orig, await png(8, 8), join(dir, 'taken.jpg'), 'jpeg', 92)).rejects.toThrow(/PICX_EXPORT_FAILED/)
    expect((await readdir(dir)).sort()).toEqual(['o.jpg', 'taken.jpg'])
  })

  test.skipIf(process.platform === 'win32')('unwritable folder fails cleanly with nothing left behind', async () => {
    const dir = await tmpDir()
    const orig = await makeJpeg(join(dir, 'o.jpg'))
    const out = join(dir, 'locked')
    await mkdir(out)
    await chmod(out, 0o555)
    locked = out
    await expect(writeExport(orig, await png(8, 8), join(out, 'o-edited.jpg'), 'jpeg', 92)).rejects.toThrow(
      new Error('PICX_EXPORT_FAILED: You don’t have permission to save in that folder.')
    )
    await chmod(out, 0o755)
    expect(await readdir(out)).toEqual([])
  })

  test('an undecodable render fails cleanly', async () => {
    const dir = await tmpDir()
    const orig = await makeJpeg(join(dir, 'o.jpg'))
    await expect(writeExport(orig, Buffer.from('nope'), join(dir, 'x.jpg'), 'jpeg', 92)).rejects.toThrow(/PICX_EXPORT_FAILED/)
    expect((await readdir(dir)).sort()).toEqual(['o.jpg'])
  })
})

describe('exportRequest', () => {
  const allowed = new Set(['/chosen'])
  test('defaults: next to the original, format quality', () => {
    expect(exportRequest({ format: 'jpeg', dir: null }, '/lib/a', allowed)).toEqual({ format: 'jpeg', quality: 92, dir: '/lib/a' })
    expect(exportRequest({ format: 'webp', quality: Number.NaN, dir: '/chosen' }, '/lib/a', allowed)).toEqual({ format: 'webp', quality: 90, dir: '/chosen' })
    expect(exportRequest({ format: 'png', quality: 500, dir: null }, '/lib/a', allowed).quality).toBe(100)
  })
  test('rejects unknown formats and folders the user never chose', () => {
    expect(() => exportRequest({ format: 'constructor' as never, dir: null }, '/lib/a', allowed)).toThrow(/^PICX_EXPORT_FAILED: /)
    expect(() => exportRequest({ format: 'jpeg', dir: '/etc' }, '/lib/a', allowed)).toThrow(/^PICX_EXPORT_FAILED: /)
  })
})
