import { mkdtemp, readdir, readFile, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import sharp from 'sharp'
import { beforeEach, describe, expect, it } from 'vitest'
import { ClipKeeper } from '../../src/main/clipboard/keeper'
import type { EditParams } from '../../src/shared/edits'

let dir: string
let src: string
/** A picture file; `other` saves the same pixels as different bytes, as another app would. */
const picture = async (colour: string, w = 40, other = false): Promise<string> => {
  const f = join(src, `${colour}-${w}-${Math.random()}.png`)
  await sharp({ create: { width: w, height: 30, channels: 3, background: colour } })
    .png({ compressionLevel: other ? 0 : 6 })
    .toFile(f)
  return f
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'picx-clips-'))
  src = await mkdtemp(join(tmpdir(), 'picx-clips-src-'))
})

describe('the pictures copied lately', () => {
  it('keeps each, newest first, with its size', async () => {
    const k = new ClipKeeper(dir, () => 1000)
    await k.add(await picture('#f00'))
    const t = { now: 2000 }
    const k2 = new ClipKeeper(dir, () => t.now)
    await k2.add(await picture('#0f0', 60))
    const l = k2.list()
    expect(l.map((c) => [c.width, c.height, c.at])).toEqual([
      [60, 30, 2000],
      [40, 30, 1000]
    ])
    expect(await readFile(k2.file(l[0].id)!)).toBeTruthy()
  })

  it('the same picture again (even saved another way) is moved to the top, not kept twice', async () => {
    let now = 0
    const k = new ClipKeeper(dir, () => ++now)
    const first = await k.add(await picture('#f00'))
    await k.add(await picture('#0f0'))
    const again = await k.add(await picture('#f00', 40, true))
    expect(again).toBe(first)
    expect(k.list().map((c) => c.id)[0]).toBe(first)
    expect(k.list()).toHaveLength(2)
  })

  it('copied again from this list: the picture that comes back is the same one, even if the clipboard changed it a little', async () => {
    let now = 1000
    const k = new ClipKeeper(dir, () => now)
    const a = await k.add(await picture('#f00'))
    await k.add(await picture('#0f0'))
    await k.copiedFromHere(a!)
    now += 100
    expect(await k.add(await picture('#00f', 50))).not.toBe(a) // another size: another picture
    await k.copiedFromHere(a!)
    now += 1500
    expect(await k.add(await picture('#f10'))).toBe(a) // what the clipboard gave back
    expect(k.list().map((c) => c.id)[0]).toBe(a)
    expect(k.list()).toHaveLength(3)
    // only the next one, and only soon after
    now += 500
    expect(await k.add(await picture('#f20'))).not.toBe(a)
    await k.copiedFromHere(a!)
    now += 10_000
    expect(await k.add(await picture('#f30'))).not.toBe(a)
    expect(k.list()).toHaveLength(5)
  })

  it('edits: kept with the picture beside its original, shown instead of it; changed again or taken off', async () => {
    const k = new ClipKeeper(dir)
    const a = (await k.add(await picture('#f00')))!
    const original = k.file(a)!
    const edited = await readFile(await picture('#888'))
    const look = { exposure: 1 } as unknown as EditParams
    k.setEdits(a, look, edited)
    const c = new ClipKeeper(dir).list()[0]
    expect(c).toMatchObject({ id: a, edits: look, editVersion: 1 })
    expect(k.shown(a)).not.toBe(original)
    expect(await readFile(k.shown(a)!)).toEqual(edited)
    expect(k.file(a)).toBe(original) // the original stays, to edit again from
    k.setEdits(a, look, edited)
    expect(k.list()[0].editVersion).toBe(2)
    k.setEdits(a, null, null)
    expect(k.list()[0].edits).toBeUndefined()
    expect(k.shown(a)).toBe(original)
    k.setEdits(a, look, edited)
    await k.remove(a)
    expect((await readdir(dir)).filter((f) => f.endsWith('.png'))).toEqual([])
  })

  it('at most ten: the oldest go, files and all', async () => {
    let now = 0
    const k = new ClipKeeper(dir, () => ++now)
    for (let i = 0; i < 12; i++)
      await k.add(await picture(`#${(i * 20).toString(16).padStart(2, '0')}0000`))
    expect(k.list()).toHaveLength(10)
    expect((await readdir(dir)).filter((f) => f.endsWith('.png'))).toHaveLength(10)
  })

  it('remove, clear, and what was saved to the library', async () => {
    const k = new ClipKeeper(dir)
    const a = await k.add(await picture('#f00'))
    const b = await k.add(await picture('#00f'))
    k.markSaved(a!, 7)
    expect(new ClipKeeper(dir).list().find((c) => c.id === a)?.savedId).toBe(7)
    await k.remove(b!)
    expect(k.list().map((c) => c.id)).toEqual([a])
    expect(k.file(b!)).toBeNull()
    await k.clear()
    expect(k.list()).toEqual([])
    expect((await readdir(dir)).filter((f) => f.endsWith('.png'))).toEqual([])
  })

  it('not a picture: nothing kept, nothing thrown', async () => {
    const k = new ClipKeeper(dir)
    const f = join(src, 'x.png')
    await writeFile(f, 'not a picture')
    expect(await k.add(f)).toBeNull()
    expect(k.list()).toEqual([])
  })

  it('a damaged list starts empty; ids from elsewhere are never files', async () => {
    await writeFile(join(dir, 'index.json'), '{nope')
    const k = new ClipKeeper(dir)
    expect(k.list()).toEqual([])
    expect(k.file('../index')).toBeNull()
  })

  it('says when the list changes', async () => {
    const k = new ClipKeeper(dir)
    let n = 0
    k.on('changed', () => n++)
    const a = await k.add(await picture('#f00'))
    await k.remove(a!)
    expect(n).toBe(2)
  })
})
