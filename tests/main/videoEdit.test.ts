import { existsSync } from 'fs'
import { copyFile, readFile, readdir } from 'fs/promises'
import { join, resolve } from 'path'
import { describe, expect, test } from 'vitest'
import { editedVideoPath, VideoEditor } from '../../src/main/video/edit'
import { makeFile, tmpDir } from '../fixtures/make'

const HELPER = resolve(__dirname, '../../native/phone-mac/dist/picx-phone')
const CLIP = resolve(__dirname, '../../e2e/fixtures/clip.mp4')

test('an edited video gets a new name', async () => {
  const d = await tmpDir()
  expect(await editedVideoPath(join(d, 'a.mp4'))).toBe(join(d, 'a-edited.mp4'))
  await makeFile(join(d, 'a-edited.mp4'))
  expect(await editedVideoPath(join(d, 'a.mp4'))).toBe(join(d, 'a-edited-2.mp4'))
  expect(await editedVideoPath(join(d, 'b.webm'))).toBe(join(d, 'b-edited.mov'))
})

test('without the Mac helper, editing is refused', async () => {
  const v = new VideoEditor(null)
  expect(v.available).toBe(false)
  await expect(v.save('/x.mp4', { startMs: 0, endMs: 1, turns: 0, mute: false }, () => undefined)).rejects.toThrow('only be edited on a Mac')
})

describe.skipIf(process.platform !== 'darwin' || !existsSync(HELPER))('on a Mac', () => {
  const setup = async () => {
    const d = await tmpDir()
    await copyFile(CLIP, join(d, 'a.mp4'))
    return { d, v: new VideoEditor(HELPER), src: join(d, 'a.mp4') }
  }

  test('trim, turn and mute make a new file; the original is untouched', async () => {
    const { d, v, src } = await setup()
    expect(await v.info(src)).toMatchObject({ ms: 4000, width: 320, height: 240, sound: true })
    const before = await readFile(src)
    const out = await v.save(src, { startMs: 1000, endMs: 3000, turns: 1, mute: true }, () => undefined)
    expect(out).toBe(join(d, 'a-edited.mp4'))
    const i = (await v.info(out!))!
    expect(Math.abs(i.ms - 2000)).toBeLessThan(120)
    expect(i).toMatchObject({ width: 240, height: 320, sound: false })
    expect(await readFile(src)).toEqual(before)
    expect((await readdir(d)).sort()).toEqual(['a-edited.mp4', 'a.mp4'])
  }, 30_000)

  test('four quarter turns in two saves come back to the start; sound stays unless muted', async () => {
    const { v, src } = await setup()
    const a = await v.save(src, { startMs: 0, endMs: 4000, turns: 3, mute: false }, () => undefined)
    const b = await v.save(a!, { startMs: 0, endMs: 4000, turns: 1, mute: false }, () => undefined)
    expect(await v.info(a!)).toMatchObject({ width: 240, height: 320, sound: true })
    expect(await v.info(b!)).toMatchObject({ width: 320, height: 240, sound: true })
  }, 30_000)

  test('what can’t be done says so and leaves nothing behind', async () => {
    const { d, v, src } = await setup()
    await makeFile(join(d, 'bad.mov'), 'not a video')
    await expect(v.save(join(d, 'bad.mov'), { startMs: 0, endMs: 1000, turns: 0, mute: false }, () => undefined)).rejects.toThrow('can’t read')
    await expect(v.save(src, { startMs: 9000, endMs: 9500, turns: 0, mute: false }, () => undefined)).rejects.toThrow('Nothing is left')
    expect(await v.info(join(d, 'bad.mov'))).toBeNull()
    const saving = v.save(src, { startMs: 0, endMs: 4000, turns: 0, mute: false }, () => undefined)
    await expect(v.save(src, { startMs: 0, endMs: 4000, turns: 0, mute: false }, () => undefined)).rejects.toThrow('Another video')
    v.cancel()
    await saving
    expect((await readdir(d)).filter((n) => n.includes('tmp'))).toEqual([])
  }, 30_000)
})
