import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync } from 'fs'
import { copyFile, mkdtemp, readFile, readdir } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let win: Page
let lib: string
const tile = (n: string) => win.locator(`[data-testid="tile"][title="${n}"]`)
const helper = process.platform === 'darwin' && existsSync(resolve('native/phone-mac/dist/picx-phone'))

test.beforeEach(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-vid-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-vid-ud-'))
  await copyFile(resolve('e2e/fixtures/clip.mp4'), join(lib, 'v.mp4'))
  app = await electron.launch({ args: [resolve('out/main/index.js'), '--disable-audio-output'], env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' } })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(tile('v.mp4')).toBeVisible({ timeout: 30_000 })
})
test.afterEach(async () => {
  await app.close()
})

test('a frame is saved as a photo beside the video', async () => {
  await tile('v.mp4').dblclick()
  const v = win.locator('.viewer-video')
  const plays = await expect.poll(() => v.evaluate((e: HTMLVideoElement) => e.videoWidth).catch(() => 0), { timeout: 8000 }).toBe(320).then(() => true, () => false)
  test.skip(!plays, 'this computer can’t play MP4')
  await v.evaluate((e: HTMLVideoElement) => {
    e.pause()
    e.currentTime = 2.5
  })
  await expect.poll(() => v.evaluate((e: HTMLVideoElement) => !e.seeking && e.currentTime)).toBe(2.5)
  await win.getByLabel('More', { exact: true }).last().click()
  await win.getByText('Save this frame as a photo').click()
  await expect(win.getByText('Saved v-frame-00m02s.jpg')).toBeVisible()
  const m = await sharp(join(lib, 'v-frame-00m02s.jpg')).metadata()
  expect([m.width, m.height, !!m.exif]).toEqual([320, 240, true])
  const { channels } = await sharp(join(lib, 'v-frame-00m02s.jpg')).stats()
  expect(Math.abs(channels[0].mean - 160)).toBeLessThan(25) // the third second's brightness
})

test('trim, rotate and mute: saved as a new video that joins the library', async () => {
  test.skip(!helper, 'Mac only')
  const before = await readFile(join(lib, 'v.mp4'))
  await tile('v.mp4').dblclick()
  await win.getByTestId('edit-video').click()
  await expect(win.getByTestId('trim-end')).toHaveText('0:04.0')
  await expect(win.getByTestId('save-video')).toBeDisabled()
  const track = (await win.locator('.trim-track').boundingBox())!
  const y = track.y + track.height / 2
  await win.mouse.move(track.x, y)
  await win.mouse.down()
  await win.mouse.move(track.x + track.width * 0.25, y, { steps: 4 })
  await win.mouse.up()
  await expect(win.getByTestId('trim-start')).toHaveText('0:01.0')
  // O: end here
  await win.mouse.click(track.x + track.width * 0.75, y)
  await win.keyboard.press('o')
  await expect(win.getByTestId('trim-length')).toHaveText('0:02.0 kept')
  // the picture there, not back at the beginning
  await expect.poll(() => win.locator('.video-editor video').evaluate((e: HTMLVideoElement) => !e.seeking && e.currentTime)).toBeGreaterThan(2.8)
  expect(await win.locator('.video-editor video').evaluate((e: HTMLVideoElement) => e.seekable.end(0))).toBe(4)
  await win.getByTestId('video-editor').getByLabel('Rotate right').click()
  await win.getByTestId('video-editor').getByText('Sound on').click()
  await win.keyboard.press('Escape')
  await expect(win.getByText('Discard your changes?')).toBeVisible()
  await win.locator('dialog').getByText('Cancel').click()
  await win.getByTestId('save-video').click()
  await expect(win.getByText('Saved v-edited.mp4')).toBeVisible({ timeout: 20_000 })
  await win.getByText('Close', { exact: true }).click()
  expect(await readFile(join(lib, 'v.mp4'))).toEqual(before)
  expect((await readdir(lib)).sort()).toEqual(['v-edited.mp4', 'v.mp4'])
  await win.keyboard.press('Escape')
  await expect(tile('v-edited.mp4')).toBeVisible({ timeout: 20_000 })
  const m = await win.evaluate(() => window.picx.queryMedia({ sort: 'taken_asc', text: 'v-edited' }, 0, 1))
  expect([m[0].width, m[0].height]).toEqual([240, 320])
  expect(Math.abs(m[0].durationMs! - 2000)).toBeLessThan(150)
})

test('playing stops at the end of the part kept', async () => {
  test.skip(!helper, 'Mac only')
  await tile('v.mp4').click()
  await win.getByTestId('edit-selection').click()
  await expect(win.getByTestId('trim-end')).toHaveText('0:04.0')
  const track = (await win.locator('.trim-track').boundingBox())!
  await win.mouse.click(track.x + track.width * 0.2, track.y + 10)
  await win.keyboard.press('o')
  await expect(win.getByTestId('trim-end')).toHaveText('0:00.8')
  await win.keyboard.press(' ')
  const v = win.locator('.video-editor video')
  // it played up to there and no further, then went back to the start
  await expect.poll(() => v.evaluate((e: HTMLVideoElement) => e.played.length > 0 && e.paused && e.currentTime === 0), { timeout: 20_000 }).toBe(true)
  expect(await v.evaluate((e: HTMLVideoElement) => e.played.end(e.played.length - 1))).toBeLessThan(2.5)
})
