import { join } from 'path'
import { describe, expect, test } from 'vitest'
import { readPhotoMeta } from '../../src/main/scan/metadata'
import { makeFile, makeJpeg, makePng, tmpDir } from '../fixtures/make'

const MTIME = 1_700_000_000_000

describe('readPhotoMeta', () => {
  test('reads date taken (local time), camera and orientation-corrected size', async () => {
    const d = await tmpDir()
    const p = await makeJpeg(join(d, 'a.jpg'), {
      width: 400,
      height: 300,
      exif: { DateTimeOriginal: '2024:07:01 10:20:30', Make: 'Canon', Model: 'Canon EOS R6', Orientation: 6 }
    })
    const m = await readPhotoMeta(p, MTIME)
    expect(m.takenAt).toBe(new Date(2024, 6, 1, 10, 20, 30).getTime())
    expect(m.cameraMake).toBe('Canon')
    expect(m.cameraModel).toBe('Canon EOS R6')
    expect(m.orientation).toBe(6)
    expect(m.width).toBe(300)
    expect(m.height).toBe(400)
  })

  test('falls back to file mtime and pixel size when there is no EXIF', async () => {
    const d = await tmpDir()
    const p = await makePng(join(d, 'a.png'), 40, 20)
    const m = await readPhotoMeta(p, MTIME)
    expect(m.takenAt).toBe(MTIME)
    expect(m.width).toBe(40)
    expect(m.height).toBe(20)
  })

  test('never throws on a zero-byte or garbage file', async () => {
    const d = await tmpDir()
    const z = await makeFile(join(d, 'z.jpg'), '')
    const g = await makeFile(join(d, 'g.png'), 'not an image at all')
    expect(await readPhotoMeta(z, MTIME)).toEqual({ takenAt: MTIME })
    expect(await readPhotoMeta(g, MTIME)).toEqual({ takenAt: MTIME })
  })
})
