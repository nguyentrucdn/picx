import { join } from 'path'
import { describe, expect, test } from 'vitest'
import { contentHash } from '../../src/main/scan/hash'
import { makeFile, tmpDir } from '../fixtures/make'

const big = (fill: number) => Buffer.alloc(300 * 1024, fill)

describe('contentHash', () => {
  test('equal content gives equal hash, regardless of name', async () => {
    const d = await tmpDir()
    const a = await makeFile(join(d, 'a.jpg'), big(1))
    const b = await makeFile(join(d, 'b.jpg'), big(1))
    expect(await contentHash(a, 300 * 1024)).toBe(await contentHash(b, 300 * 1024))
    expect(await contentHash(a, 300 * 1024)).toMatch(/^[0-9a-f]{40}$/)
  })

  test('a change in the first 64 KiB changes the hash', async () => {
    const d = await tmpDir()
    const buf = big(1)
    const a = await makeFile(join(d, 'a.jpg'), buf)
    const changed = Buffer.from(buf)
    changed[10] = 9
    const b = await makeFile(join(d, 'b.jpg'), changed)
    expect(await contentHash(a, buf.length)).not.toBe(await contentHash(b, buf.length))
  })

  test('a change only in the middle of a large file keeps the hash (documented trade-off)', async () => {
    const d = await tmpDir()
    const buf = big(1)
    const a = await makeFile(join(d, 'a.jpg'), buf)
    const changed = Buffer.from(buf)
    changed[150 * 1024] = 9
    const b = await makeFile(join(d, 'b.jpg'), changed)
    expect(await contentHash(a, buf.length)).toBe(await contentHash(b, buf.length))
  })

  test('small files hash fully', async () => {
    const d = await tmpDir()
    const a = await makeFile(join(d, 'a.jpg'), 'abc')
    const b = await makeFile(join(d, 'b.jpg'), 'abd')
    expect(await contentHash(a, 3)).not.toBe(await contentHash(b, 3))
  })
})
