import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync } from 'fs'
import { copyFile, mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

// The clip is 4 s long, 320 × 240, and brighter each second.
let app: ElectronApplication
let win: Page
let lib: string
const helper = process.platform === 'darwin' && existsSync(resolve('native/phone-mac/dist/picx-phone'))
test.skip(!helper, 'Mac only')

const tile = (n: string) => win.locator(`[data-testid="tile"][title="${n}"]`)
const editor = () => win.getByTestId('video-editor')
const shot = async (name: string): Promise<void> => void (process.env.PICX_SHOTS && (await win.screenshot({ path: join(process.env.PICX_SHOTS, `${name}.png`) })))

test.beforeEach(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-vt-lib-'))
  await copyFile(resolve('e2e/fixtures/clip.mp4'), join(lib, 'a.mp4'))
  app = await electron.launch({ args: [resolve('out/main/index.js'), '--disable-audio-output'], env: { ...process.env, PICX_USER_DATA: await mkdtemp(join(tmpdir(), 'picx-vt-ud-')), PICX_AUTO_ANALYSIS: '0' } })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(tile('a.mp4')).toBeVisible({ timeout: 30_000 })
})
test.afterEach(async () => {
  await app.close()
})

async function open(): Promise<void> {
  await tile('a.mp4').click()
  await win.getByTestId('edit-selection').click()
  await expect(win.getByTestId('trim-end')).toHaveText('0:04.0')
}
async function goTo(share: number): Promise<void> {
  const b = (await win.locator('.trim-track').boundingBox())!
  await win.mouse.click(b.x + b.width * share, b.y + 12)
}
/** Save, and read the new video: its length, size, and the colour at places (time, x, y of 0–1). */
async function saved(name: string, at: [number, number, number][]): Promise<{ s: number; w: number; h: number; px: number[][] }> {
  await win.getByTestId('save-video').click()
  await expect(win.getByText(`Saved ${name}`)).toBeVisible({ timeout: 30_000 })
  let id = 0
  await expect.poll(async () => (id = (await win.evaluate((n) => window.picx.queryMedia({ sort: 'taken_asc', text: n }, 0, 1), name))[0]?.id ?? 0), { timeout: 20_000 }).toBeGreaterThan(0)
  return look(id, at)
}
const look = (id: number, at: [number, number, number][]): Promise<{ s: number; w: number; h: number; px: number[][] }> =>
  win.evaluate(
    async ({ id, at }) => {
      const v = document.createElement('video')
      v.crossOrigin = 'anonymous'
      v.muted = true
      v.src = `picx://original/${id}`
      await new Promise((ok, no) => ((v.onloadeddata = ok), (v.onerror = no)))
      const c = document.createElement('canvas')
      c.width = v.videoWidth
      c.height = v.videoHeight
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      const px: number[][] = []
      for (const [t, x, y] of at) {
        v.currentTime = t
        await new Promise((ok) => (v.onseeked = ok))
        ctx.drawImage(v, 0, 0)
        px.push([...ctx.getImageData(Math.floor(x * (c.width - 1)), Math.floor(y * (c.height - 1)), 1, 1).data.slice(0, 3)])
      }
      return { s: v.duration, w: v.videoWidth, h: v.videoHeight, px }
    },
    { id, at }
  )
const ids = (): Promise<number[]> => win.evaluate(async () => (await window.picx.queryMedia({ sort: 'taken_asc' }, 0, 50)).map((m) => m.id))
const near = (a: number[], b: number[], d = 6): void => a.forEach((v, i) => expect(Math.abs(v - b[i]), `${a} vs ${b}`).toBeLessThanOrEqual(d))

test('cut out the middle, twice as fast', async () => {
  const src = await look((await ids())[0], [[0.5, 0.5, 0.5], [1.5, 0.5, 0.5], [2.5, 0.5, 0.5], [3.5, 0.5, 0.5]])
  await open()
  for (const at of [0.25, 0.5]) {
    await goTo(at)
    await win.keyboard.press('s')
  }
  await expect(win.getByTestId('part')).toHaveCount(3)
  await goTo(0.4)
  await win.keyboard.press('Delete')
  await expect(win.getByTestId('gap')).toHaveCount(1)
  await expect(win.getByTestId('trim-length')).toHaveText('0:03.0 kept')
  await win.keyboard.press('Meta+z')
  await expect(win.getByTestId('gap')).toHaveCount(0)
  await win.keyboard.press('Meta+Shift+z')
  await expect(win.getByTestId('gap')).toHaveCount(1)
  await editor().getByRole('button', { name: '2×' }).click()
  await expect(win.getByTestId('trim-length')).toHaveText('0:01.5 kept')
  await shot('cut')

  // it plays over the cut, and stops at the end
  await goTo(0.02)
  const v = editor().locator('video')
  await v.evaluate((e: HTMLVideoElement) => {
    const w = window as unknown as { seen: number[] }
    w.seen = []
    e.addEventListener('timeupdate', () => w.seen.push(e.currentTime))
  })
  await win.keyboard.press(' ')
  await expect(win.getByLabel('Pause', { exact: true })).toBeVisible()
  await expect(win.getByLabel('Play', { exact: true })).toBeVisible({ timeout: 20_000 })
  const seen = await win.evaluate(() => (window as unknown as { seen: number[] }).seen)
  expect(seen.some((t) => t > 2.2)).toBe(true)
  expect(seen.filter((t) => t > 1.35 && t < 1.95)).toEqual([])

  const out = await saved('a-edited.mp4', [[0.25, 0.5, 0.5], [0.75, 0.5, 0.5], [1.25, 0.5, 0.5]])
  expect(Math.abs(out.s - 1.5)).toBeLessThan(0.08)
  near(out.px[0], src.px[0])
  near(out.px[1], src.px[2])
  near(out.px[2], src.px[3])
})

test('crop, colours and text look as they did while editing', async () => {
  await skipWithoutWebGL(win)
  await open()
  await goTo(0.6)
  const panel = win.locator('.video-panel')
  await panel.getByRole('button', { name: 'Crop' }).click()
  await panel.getByRole('button', { name: '1:1' }).click()
  await panel.getByRole('button', { name: 'Apply crop' }).click()
  await expect(win.getByTestId('video-size')).toHaveText('240 × 240')
  await panel.getByRole('button', { name: 'Warm', exact: true }).click()
  await win.getByTestId('slider-exposure').locator('input').fill('0.5')
  await win.getByTestId('slider-exposure').locator('input').dispatchEvent('pointerup')
  await panel.getByRole('button', { name: '+ Add text' }).click()
  await panel.getByLabel('Text', { exact: true }).fill('HHHHHH')
  await panel.getByRole('button', { name: 'Colour #ff3b30' }).click()
  const t = (await win.getByTestId('video-text').boundingBox())!
  const f = (await win.getByTestId('video-frame').boundingBox())!
  await win.mouse.move(t.x + t.width / 2, t.y + t.height / 2)
  await win.mouse.down()
  await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2, { steps: 4 })
  await win.mouse.up()
  await shot('look')
  const preview = await win.getByTestId('video-canvas').evaluate((c: HTMLCanvasElement) => {
    const x = document.createElement('canvas')
    x.width = c.width
    x.height = c.height
    const ctx = x.getContext('2d')!
    ctx.drawImage(c, 0, 0)
    return [...ctx.getImageData(c.width >> 2, c.height >> 2, 1, 1).data.slice(0, 3)]
  })
  const row = Array.from({ length: 41 }, (_, i): [number, number, number] => [2.6, 0.3 + i * 0.01, 0.5])
  const out = await saved('a-edited.mp4', [[2.4, 0.25, 0.25], [0.5, 0.5, 0.5], ...row])
  expect([out.w, out.h]).toEqual([240, 240])
  near(out.px[0], preview, 8)
  // the text is in the middle from 2.4 s, not before
  expect(out.px.slice(2).some(([r, g]) => r > 200 && g < 110)).toBe(true)
  expect(out.px[1][0] - out.px[1][1]).toBeLessThan(60)
})

test('join two videos, with music and a smaller picture', async () => {
  await copyFile(resolve('e2e/fixtures/clip.mp4'), join(lib, 'b.mp4'))
  await expect(tile('b.mp4')).toBeVisible({ timeout: 30_000 })
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as never
  }, join(lib, 'a.mp4'))
  await tile('a.mp4').click()
  await tile('b.mp4').click({ modifiers: ['Meta'] })
  await win.getByRole('button', { name: 'Join videos' }).click()
  await expect(win.getByTestId('trim-end')).toHaveText('0:08.0')
  await expect(win.getByTestId('clip')).toHaveCount(2)
  await expect(win.getByTestId('save-video')).toBeEnabled()
  const panel = win.locator('.video-panel')
  await panel.getByRole('button', { name: '+ Add music' }).click()
  await expect(panel.getByText('♪ a.mp4')).toBeVisible()
  await panel.getByRole('button', { name: '+ Add a video' }).click()
  await win.locator('.video-picker-list button').first().click()
  await expect(win.getByTestId('clip')).toHaveCount(3)
  await shot('join')
  await win.getByTestId('clip').last().getByRole('button', { name: /^Remove/ }).click()
  await expect(win.getByTestId('trim-end')).toHaveText('0:08.0')
  // rotated and flipped: only the second one
  await goTo(0.75)
  await panel.getByLabel('Rotate right').click()
  // across the seam
  await goTo(0.45)
  await win.keyboard.press(' ')
  await expect.poll(() => editor().locator('video').nth(1).evaluate((e: HTMLVideoElement) => e.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.3)
  await win.keyboard.press(' ')
  await panel.getByLabel('File size').selectOption('10')
  const out = await saved('a-edited.mp4', [[2.5, 0.02, 0.5], [6.5, 0.02, 0.5], [6.5, 0.5, 0.5]])
  expect(Math.abs(out.s - 8)).toBeLessThan(0.1)
  expect([out.w, out.h]).toEqual([320, 240])
  expect(out.px[0][0]).toBeGreaterThan(100)
  near(out.px[1], [0, 0, 0]) // beside the upright one
  near(out.px[2], out.px[0], 10)
})
