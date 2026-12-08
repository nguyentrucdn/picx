import { existsSync } from 'fs'
import { copyFile, readFile, readdir, stat } from 'fs/promises'
import { join, resolve } from 'path'
import { describe, expect, test } from 'vitest'
import { editedVideoPath, VideoEditor } from '../../src/main/video/edit'
import { DEFAULT_EDITS, type EditParams } from '../../src/shared/edits'
import { jobOf, newProject, removePart, splitAt, trimTo, type VideoProject } from '../../src/shared/videoEdits'
import { makeFile, tmpDir } from '../fixtures/make'

const HELPER = resolve(__dirname, '../../native/phone-mac/dist/picx-phone')
const CLIP = resolve(__dirname, '../../e2e/fixtures/clip.mp4')

const project = (n = 1, edits: Partial<EditParams> = {}): VideoProject =>
  newProject(Array.from({ length: n }, (_, i) => ({ key: String(i), id: 1, name: 'a', ms: 4000, width: 320, height: 240, edits: { ...DEFAULT_EDITS, ...edits } })))
const save = (v: VideoEditor, src: string, p: VideoProject, music: string | null = null): Promise<string | null> =>
  v.save(jobOf(p, [], []), { clips: p.clips.map(() => src), music }, () => undefined)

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
  await expect(save(v, '/x.mp4', project())).rejects.toThrow('only be edited on a Mac')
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
    const out = await save(v, src, { ...trimTo(trimTo(project(1, { rotate90: 1 }), 'start', 1000), 'end', 3000), mute: true })
    expect(out).toBe(join(d, 'a-edited.mp4'))
    const i = (await v.info(out!))!
    expect(Math.abs(i.ms - 2000)).toBeLessThan(120)
    expect(i).toMatchObject({ width: 240, height: 320, sound: false })
    expect(await readFile(src)).toEqual(before)
    expect((await readdir(d)).sort()).toEqual(['a-edited.mp4', 'a.mp4'])
  }, 30_000)

  test('four quarter turns in two saves come back to the start; sound stays unless muted', async () => {
    const { v, src } = await setup()
    const a = await save(v, src, project(1, { rotate90: 3 }))
    const b = await save(v, a!, { ...project(), clips: [{ ...project().clips[0], width: 240, height: 320, edits: { ...DEFAULT_EDITS, rotate90: 1 } }] })
    expect(await v.info(a!)).toMatchObject({ width: 240, height: 320, sound: true })
    expect(await v.info(b!)).toMatchObject({ width: 320, height: 240, sound: true })
  }, 30_000)

  test('what can’t be done says so and leaves nothing behind', async () => {
    const { d, v, src } = await setup()
    await makeFile(join(d, 'bad.mov'), 'not a video')
    await expect(save(v, join(d, 'bad.mov'), project())).rejects.toThrow('can’t read')
    await expect(save(v, src, { ...project(), parts: [{ start: 9000, end: 9500 }] })).rejects.toThrow('Nothing is left')
    expect(await v.info(join(d, 'bad.mov'))).toBeNull()
    const saving = save(v, src, project())
    await expect(save(v, src, project())).rejects.toThrow('Another video')
    v.cancel()
    await saving
    expect((await readdir(d)).filter((n) => n.includes('tmp'))).toEqual([])
  }, 30_000)

  test('cuts, speed, fades and size', async () => {
    const { v, src } = await setup()
    const cut = removePart(splitAt(splitAt(project(), 1000), 2000), 1)
    const len = async (p: VideoProject): Promise<number> => (await v.info((await save(v, src, p))!))!.ms
    expect(Math.abs((await len(cut)) - 3000)).toBeLessThan(80)
    expect(Math.abs((await len({ ...cut, speed: 2, fadeIn: 500, fadeOut: 500 })) - 1500)).toBeLessThan(80)
    expect(Math.abs((await len({ ...project(), speed: 0.5 })) - 8000)).toBeLessThan(80)
    const small = await v.info((await save(v, src, { ...project(1, { crop: { x: 0, y: 0, w: 0.5, h: 1 } }), side: 100 }))!)
    expect(small).toMatchObject({ width: 100, height: 150, sound: true })
  }, 60_000)

  test('no larger than asked', async () => {
    const { v, src } = await setup()
    const out = await save(v, src, { ...project(), maxMB: 0.1 })
    expect((await stat(out!)).size).toBeLessThanOrEqual(100_000)
    await expect(save(v, src, { ...project(), speed: 0.1, maxMB: 0.1 })).rejects.toThrow('too long')
  }, 60_000)

  test('joined, with music', async () => {
    const { v, src, d } = await setup()
    // the video's own sound will do as music, from its start again when it ends
    const out = await save(v, src, { ...project(2), mute: true, music: { token: '', name: '', volume: 1 } }, src)
    const i = (await v.info(out!))!
    expect(Math.abs(i.ms - 8000)).toBeLessThan(80)
    expect(i).toMatchObject({ width: 320, height: 240, sound: true })
    await makeFile(join(d, 'bad.mp3'), 'not music')
    await expect(save(v, src, { ...project(), music: { token: '', name: '', volume: 1 } }, join(d, 'bad.mp3'))).rejects.toThrow('can’t play this music')
  }, 60_000)
})
