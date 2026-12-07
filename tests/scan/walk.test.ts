import { chmod, mkdir } from 'fs/promises'
import { join, basename } from 'path'
import { describe, expect, test } from 'vitest'
import { classify } from '../../src/shared/formats'
import { walk, type WalkEntry } from '../../src/main/scan/walk'
import { makeFile, makeJpeg, tmpDir } from '../fixtures/make'

async function collect(root: string): Promise<string[]> {
  const out: string[] = []
  for await (const e of walk(root)) out.push(e.path)
  return out.sort()
}

describe('classify', () => {
  test('classifies photos, videos, raw and aae case-insensitively', () => {
    expect(classify('/a/IMG.JPG')).toEqual({ kind: 'photo' })
    expect(classify('/a/x.heic')).toEqual({ kind: 'photo' })
    expect(classify('/a/x.tif')).toEqual({ kind: 'photo' })
    expect(classify('/a/x.MOV')).toEqual({ kind: 'video' })
    expect(classify('/a/x.mkv')).toEqual({ kind: 'video' })
    expect(classify('/a/x.CR2')).toEqual({ role: 'raw' })
    expect(classify('/a/x.dng')).toEqual({ role: 'raw' })
    expect(classify('/a/x.AAE')).toEqual({ role: 'aae' })
    expect(classify('/a/notes.txt')).toBeNull()
    expect(classify('/a/noext')).toBeNull()
  })
})

describe('walk', () => {
  test('yields only media under unicode paths and skips hidden and system dirs', async () => {
    const root = await tmpDir()
    const keep = await makeJpeg(join(root, 'ảnh đẹp 📷', 'IMG 1.jpg'))
    await makeJpeg(join(root, '.hidden', 'a.jpg'))
    await makeJpeg(join(root, '@eaDir', 'b.jpg'))
    await makeFile(join(root, '.DS_Store'))
    await makeFile(join(root, 'notes.txt'))
    const raw = await makeFile(join(root, 'b.CR2'))
    const vid = await makeFile(join(root, 'c.MP4'))
    const files = await collect(root)
    expect(files).toEqual([keep, raw, vid].sort())
  })

  test('reports size and mtime', async () => {
    const root = await tmpDir()
    await makeFile(join(root, 'a.jpg'), 'hello')
    const entries: WalkEntry[] = []
    for await (const e of walk(root)) entries.push(e)
    expect(entries).toHaveLength(1)
    expect(entries[0].size).toBe(5)
    expect(entries[0].mtimeMs).toBeGreaterThan(0)
  })

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'unreadable subdirectory is skipped, not fatal',
    async () => {
      const root = await tmpDir()
      await makeJpeg(join(root, 'ok.jpg'))
      const locked = join(root, 'locked')
      await mkdir(locked)
      await makeJpeg(join(locked, 'x.jpg'))
      await chmod(locked, 0o000)
      try {
        expect((await collect(root)).map((p) => basename(p))).toEqual(['ok.jpg'])
      } finally {
        await chmod(locked, 0o755)
      }
    }
  )
})
