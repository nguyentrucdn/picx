import { execFileSync } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import sharp from 'sharp'
import { describe, expect, test } from 'vitest'
import { getHeicDecoder } from '../../src/main/thumbs/heic'
import { renderThumbAndPreview } from '../../src/main/thumbs/render'
import { previewPath, thumbPath } from '../../src/main/paths'
import { makeFile, makeJpeg, tmpDir } from '../fixtures/make'

describe('renderThumbAndPreview', () => {
  test('applies EXIF orientation and sizes preview and thumb', async () => {
    const d = await tmpDir()
    const src = await makeJpeg(join(d, 'big.jpg'), { width: 4000, height: 3000, exif: { Orientation: 6 } })
    expect(await renderThumbAndPreview(src, d, 'abcdef')).toBe('ready')
    expect(previewPath(d, 'abcdef')).toBe(join(d, 'cache', 'previews', 'ab', 'abcdef.jpg'))
    const p = await sharp(previewPath(d, 'abcdef')).metadata()
    expect([p.width, p.height, p.format]).toEqual([1536, 2048, 'jpeg'])
    const t = await sharp(thumbPath(d, 'abcdef')).metadata()
    expect([t.width, t.height, t.format]).toEqual([240, 320, 'webp'])
  })

  test('small images are not enlarged', async () => {
    const d = await tmpDir()
    const src = await makeJpeg(join(d, 's.jpg'), { width: 100, height: 50 })
    await renderThumbAndPreview(src, d, 'aa11')
    expect((await sharp(previewPath(d, 'aa11')).metadata()).width).toBe(100)
  })

  test('zero-byte and garbage files fail without leaving cache files', async () => {
    const d = await tmpDir()
    const z = await makeFile(join(d, 'z.jpg'), '')
    const g = await makeFile(join(d, 'g.png'), 'definitely not a png')
    expect(await renderThumbAndPreview(z, d, 'zz00')).toBe('failed')
    expect(await renderThumbAndPreview(g, d, 'gg00')).toBe('failed')
    expect(existsSync(previewPath(d, 'zz00'))).toBe(false)
    expect(existsSync(thumbPath(d, 'gg00'))).toBe(false)
  })

  test('HEIC is unsupported when no OS decoder is available', async () => {
    const d = await tmpDir()
    const h = await makeFile(join(d, 'x.heic'), Buffer.alloc(100, 1))
    expect(await renderThumbAndPreview(h, d, 'hh00', { heicDecoder: null })).toBe('unsupported')
  })

  test.skipIf(process.platform !== 'darwin')('HEIC renders through the macOS decoder', async () => {
    const d = await tmpDir()
    const jpg = await makeJpeg(join(d, 'src.jpg'), { width: 300, height: 200 })
    const heic = join(d, 'photo.heic')
    execFileSync('sips', ['-s', 'format', 'heic', jpg, '--out', heic], { stdio: 'ignore' })
    expect(getHeicDecoder()).not.toBeNull()
    expect(await renderThumbAndPreview(heic, d, 'hc00')).toBe('ready')
    const p = await sharp(previewPath(d, 'hc00')).metadata()
    expect([p.width, p.height]).toEqual([300, 200])
  })
})
