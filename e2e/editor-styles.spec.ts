import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import { DEFAULT_EDITS, type EditParams } from '../src/shared/edits'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let page: Page
let id: number

test.beforeAll(async () => {
  const lib = await mkdtemp(join(tmpdir(), 'picx-sty-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-sty-ud-'))
  await writeFile(join(lib, 'photo.png'), await scene(64, 48))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0', PICX_TEST_MODELS_CATALOG: 'none' }
  })
  win = await app.firstWindow()
  await skipWithoutWebGL(win)
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  id = await win.evaluate(() => window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10).then((r) => r[0].id))
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, file) => {
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    void w.loadFile(file)
  }, resolve('out/renderer/pipeline-check.html'))
  page = await opened
  await page.waitForFunction(() => 'picxPipeline' in window)
})

test.afterAll(async () => {
  await app?.close()
})

/** Stripes, a gradient and a dark square: something for every effect to work on. */
async function scene(w: number, h: number): Promise<Buffer> {
  const px = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3
      const dark = x > w / 3 && x < w / 2 && y > h / 3 && y < (2 * h) / 3
      px[i] = dark ? 20 : (x * 255) / w
      px[i + 1] = dark ? 20 : (y * 255) / h
      px[i + 2] = dark ? 20 : x % 8 < 4 ? 200 : 60
    }
  return sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()
}

async function rgba(w: number, h: number): Promise<number[]> {
  return [...(await sharp(await scene(w, h)).ensureAlpha().raw().toBuffer())]
}

type Run = (img: number[], w: number, h: number, params: unknown, outW: number, outH: number, styled?: number[] | null) => Promise<number[]>
async function run(p: Partial<EditParams>, styled: number[] | null = null): Promise<number[]> {
  const img = await rgba(64, 48)
  return page.evaluate(
    ([img, params, styled]) => (window as unknown as { picxPipeline: Run }).picxPipeline(img, 64, 48, params, 64, 48, styled),
    [img, { ...DEFAULT_EDITS, ...p }, styled] as const
  )
}

const diff = (a: number[], b: number[]): number => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length

for (const fx of ['fx-cartoon', 'fx-sketch', 'fx-oil', 'fx-dots', 'fx-pixel']) {
  test(`${fx} changes the picture and 0 % strength leaves it unchanged`, async () => {
    const plain = await run({})
    expect(diff(await run({ style: { id: fx, strength: 100 } }), plain)).toBeGreaterThan(4)
    expect(diff(await run({ style: { id: fx, strength: 0 } }), plain)).toBeLessThan(0.5)
  })
}

test('an AI style is drawn from the styled picture, mixed by strength', async () => {
  const blue = Array.from({ length: 64 * 48 }, () => [0, 0, 255, 255]).flat()
  const full = await run({ style: { id: 'anime-hayao', strength: 100 } }, blue)
  for (let i = 0; i < full.length; i += 4) expect(full.slice(i, i + 3)).toEqual([0, 0, 255])
  const half = await run({ style: { id: 'anime-hayao', strength: 50 } }, blue)
  const plain = await run({})
  expect(Math.abs(half[2] - (plain[2] + 255) / 2)).toBeLessThanOrEqual(2)
  // no styled picture yet (or no model): drawn without the style
  expect(diff(await run({ style: { id: 'anime-hayao', strength: 100 } }, null), plain)).toBeLessThan(0.5)
})

test('the style comes before light and colour', async () => {
  // the styled picture is pure green; made grey afterwards it is a light grey (the photo there is dark blue)
  const green = Array.from({ length: 64 * 48 }, () => [0, 255, 0, 255]).flat()
  const out = await run({ style: { id: 'anime-hayao', strength: 100 }, saturation: -100 }, green)
  expect(Math.abs(out[0] - out[2])).toBeLessThanOrEqual(1)
  expect(out[0]).toBeGreaterThan(150)
})

test('renderFullRes without the model draws unstyled', async () => {
  type Full = (id: number, params: unknown) => Promise<number[]>
  const full = (p: Partial<EditParams>) =>
    page.evaluate(([i, params]) => (window as unknown as { picxFullResPixels: Full }).picxFullResPixels(i, params), [id, { ...DEFAULT_EDITS, ...p }] as const)
  const plain = await full({})
  expect(await full({ style: { id: 'anime-hayao', strength: 100 } })).toEqual(plain)
  expect(diff(await full({ style: { id: 'fx-cartoon', strength: 100 } }), plain)).toBeGreaterThan(4)
})
