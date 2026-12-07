import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { spawn } from 'child_process'
import { copyFile, mkdtemp, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { makeFile, makeJpeg } from '../tests/fixtures/make'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let win: Page
let lib: string
let ud: string

const DEC = new Date(2026, 11, 1, 12)

test.beforeAll(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-e2e-lib-'))
  ud = await mkdtemp(join(tmpdir(), 'picx-e2e-ud-'))
  for (let i = 0; i < 5; i++) {
    const month = i < 3 ? '12' : '11'
    await makeJpeg(join(lib, `photo${i}.jpg`), {
      width: 640, height: 480, color: ['#3a6', '#a63', '#36a', '#a36', '#6a3'][i],
      exif: { DateTimeOriginal: `2026:${month}:0${i + 2} 10:00:00`, Model: 'Test Cam' }
    })
  }
  await makeJpeg(join(lib, 'IMG_9.jpg'), { exif: { DateTimeOriginal: '2026:11:20 09:00:00' } })
  await makeFile(join(lib, 'IMG_9.mov'), Buffer.alloc(2048, 3))
  await copyFile(resolve('e2e/fixtures/clip.webm'), join(lib, 'clip.webm'))
  await makeFile(join(lib, 'broken.jpg'), '')
  for (const f of ['clip.webm', 'broken.jpg', 'IMG_9.mov']) await utimes(join(lib, f), DEC, DEC)

  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 800 })
})

test.afterAll(async () => {
  await app?.close()
})

test('first run shows onboarding', async () => {
  await expect(win.getByRole('heading', { name: 'Add your photo folders' })).toBeVisible()
})

test('adding a folder indexes photos, live photos, videos and broken files', async () => {
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await expect(win.getByTestId('tile')).toHaveCount(8, { timeout: 15_000 })
  await expect(win.locator('.grid-header')).toHaveText(['December 2026', 'November 2026'])
  await expect(win.locator('.tile', { hasText: 'LIVE' })).toHaveCount(1)
  await expect(win.locator('.tile .placeholder.failed')).toHaveCount(1)
  await expect(win.locator('.tile img')).toHaveCount(7)
})

test('viewer shows the photo and rating keys update it', async () => {
  await win.getByTestId('tile').first().dblclick()
  await expect(win.getByTestId('viewer')).toBeVisible()
  await expect.poll(() => win.evaluate(() => (document.querySelector('.stage img') as HTMLImageElement)?.naturalWidth ?? 0)).toBeGreaterThan(0)
  await win.keyboard.press('i')
  await win.keyboard.press('5')
  await expect(win.getByTestId('info-rating')).toHaveText('★★★★★')
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('viewer')).toBeHidden()
  await expect(win.locator('.tile .stars').first()).toHaveText('★★★★★')
})

test('videos play inline', async () => {
  const idx = await win.getByTestId('tile').evaluateAll((els) => els.findIndex((e) => e.textContent?.includes('▶')))
  expect(idx).toBeGreaterThanOrEqual(0)
  await win.getByTestId('tile').nth(idx).dblclick()
  await expect.poll(() => win.evaluate(() => document.querySelector('video')?.readyState ?? 0)).toBeGreaterThanOrEqual(1)
  await win.keyboard.press('Escape')
})

test('search narrows the grid', async () => {
  await win.getByTestId('search').fill('photo3')
  await expect(win.getByTestId('tile')).toHaveCount(1)
  await win.getByTestId('search').fill('')
  await expect(win.getByTestId('tile')).toHaveCount(8)
})

test('a second launch on the same library exits and leaves the first running', async () => {
  const electronPath = require('electron') as unknown as string
  // CI Linux runners need --no-sandbox (no setuid chrome-sandbox); Playwright adds it for the first app.
  const args = [...(process.platform === 'linux' ? ['--no-sandbox'] : []), resolve('out/main/index.js')]
  const second = spawn(electronPath, args, {
    env: { ...process.env, PICX_USER_DATA: ud },
    stdio: 'ignore'
  })
  const code = await new Promise<number | null>((res) => {
    const t = setTimeout(() => {
      second.kill()
      res(-1)
    }, 15_000)
    second.on('exit', (c) => {
      clearTimeout(t)
      res(c)
    })
  })
  expect(code).toBe(0)
  await expect(win.getByTestId('tile')).toHaveCount(8)
})

test('the open photo stays put when new photos arrive, and ratings hit that photo', async () => {
  await win.getByTestId('tile').first().dblclick()
  const name = win.locator('.viewer-bar .name')
  const before = await name.innerText()
  // A newer photo sorts before the open one, shifting every index by one.
  await makeJpeg(join(lib, 'newest.jpg'), { exif: { DateTimeOriginal: '2026:12:31 23:00:00' } })
  await expect
    .poll(() => win.evaluate(() => window.picx.countMedia({ sort: 'taken_desc' })), { timeout: 15_000 })
    .toBe(9)
  await win.waitForTimeout(1500)
  await expect(name).toHaveText(before)
  await win.keyboard.press('2')
  await win.keyboard.press('Escape')
  const items = await win.evaluate(() => window.picx.queryMedia({ sort: 'taken_desc' }, 0, 50))
  expect(items.find((i) => i.name === before)?.rating).toBe(2)
  expect(items.find((i) => i.name === 'newest.jpg')?.rating).toBe(0)
})
