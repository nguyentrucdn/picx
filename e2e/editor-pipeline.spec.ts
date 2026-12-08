import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { skipWithoutWebGL } from './webgl'
import { DEFAULT_EDITS, type EditParams } from '../src/shared/edits'

let app: ElectronApplication
let page: Page

test.beforeAll(async () => {
  const ud = await mkdtemp(join(tmpdir(), 'picx-pipe-'))
  app = await electron.launch({ args: [resolve('out/main/index.js')], env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' } })
  await skipWithoutWebGL(await app.firstWindow())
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

/** 2×2 image: red, green / blue, mid-gray (sRGB 128). */
const IMG = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 128, 128, 128, 255]

async function run(p: Partial<EditParams>, outW = 2, outH = 2, img = IMG, w = 2, h = 2): Promise<number[]> {
  return page.evaluate(
    ([img, w, h, params, outW, outH]) =>
      (window as unknown as { picxPipeline: (...a: unknown[]) => Promise<number[]> }).picxPipeline(img, w, h, params, outW, outH),
    [img, w, h, { ...DEFAULT_EDITS, ...p }, outW, outH] as const
  )
}

const px = (out: number[], i: number) => out.slice(i * 4, i * 4 + 3)

test('identity leaves pixels unchanged', async () => {
  const out = await run({})
  for (let i = 0; i < IMG.length; i++) expect(Math.abs(out[i] - IMG[i])).toBeLessThanOrEqual(1)
})

test('exposure +1 EV doubles linear light (sRGB 0.5 → 0.686)', async () => {
  const gray = px(await run({ exposure: 1 }), 3)
  for (const c of gray) expect(c / 255).toBeCloseTo(0.686, 1)
})

test('saturation −100 makes every pixel gray', async () => {
  const out = await run({ saturation: -100 })
  for (let i = 0; i < 4; i++) {
    const [r, g, b] = px(out, i)
    expect(Math.abs(r - g)).toBeLessThanOrEqual(1)
    expect(Math.abs(g - b)).toBeLessThanOrEqual(1)
  }
})

test('warmer temperature raises red and lowers blue', async () => {
  const [r, , b] = px(await run({ temperature: 100 }), 3)
  expect(r).toBeGreaterThan(128)
  expect(b).toBeLessThan(128)
})

test('a clockwise quarter turn moves the top-left pixel to the top-right', async () => {
  const out = await run({ rotate90: 1 })
  expect(px(out, 1)).toEqual([255, 0, 0]) // red now top-right
  expect(px(out, 0)).toEqual([0, 0, 255]) // blue (was bottom-left) now top-left
})

test('horizontal flip mirrors the image', async () => {
  const out = await run({ flipH: true })
  expect(px(out, 0)).toEqual([0, 255, 0])
  expect(px(out, 1)).toEqual([255, 0, 0])
})

test('a render on a lost context is refused instead of encoding a blank image', async () => {
  const msg = await page.evaluate(() => (window as unknown as { picxRenderAfterLoss: () => Promise<string> }).picxRenderAfterLoss())
  expect(msg).toMatch(/graphics/i)
})

/** An 8×8 picture: left half `a`, right half `b`, plus optional speckles. */
const halves = (a: number, b: number, speckle = 0): number[] =>
  Array.from({ length: 64 }, (_, i) => {
    const v = (i % 8 < 4 ? a : b) + (speckle ? ((i * 7) % 3 - 1) * speckle : 0)
    return [v, v, v, 255]
  }).flat()
const row = (out: number[], y = 4): number[] => Array.from({ length: 8 }, (_, x) => out[(y * 8 + x) * 4])
const spread = (v: number[]): number => Math.max(...v) - Math.min(...v)

test('whites and blacks move the ends of the range, not past them', async () => {
  const at = async (p: Partial<EditParams>): Promise<number[]> => row(await run(p, 8, 8, halves(20, 235), 8, 8))
  const base = await at({})
  expect((await at({ whites: 100 }))[7]).toBeGreaterThan(base[7])
  expect((await at({ whites: -100 }))[7]).toBeLessThan(base[7])
  expect((await at({ blacks: 100 }))[0]).toBeGreaterThan(base[0])
  expect((await at({ blacks: -100 }))[0]).toBeLessThan(base[0])
})

test('sharpness steepens an edge and leaves flat areas alone', async () => {
  const out = row(await run({ sharpness: 100 }, 8, 8, halves(100, 150), 8, 8))
  expect(out[4] - out[3]).toBeGreaterThan(60)
  expect(Math.abs(out[0] - 100)).toBeLessThanOrEqual(1)
})

test('noise reduction smooths speckles but keeps edges', async () => {
  const img = halves(80, 180, 8)
  const before = row(img)
  const out = row(await run({ noise: 100 }, 8, 8, img, 8, 8))
  expect(spread(out.slice(0, 4))).toBeLessThan(spread(before.slice(0, 4)) * 0.6)
  expect(out[5] - out[2]).toBeGreaterThan(75)
})

test('clarity raises or lowers local contrast', async () => {
  const diff = async (clarity: number): Promise<number> => {
    // big enough for the blurred surroundings to differ from the edge itself
    const n = 64
    const img = Array.from({ length: n * n }, (_, i) => (i % n < n / 2 ? [110, 110, 110, 255] : [140, 140, 140, 255])).flat()
    const out = await run({ clarity }, n, n, img, n, n)
    return out[(n * 32 + 32) * 4] - out[(n * 32 + 31) * 4]
  }
  const base = await diff(0)
  expect(await diff(100)).toBeGreaterThan(base)
  expect(await diff(-100)).toBeLessThan(base)
})

test('the vignette darkens or lightens the corners only', async () => {
  const flat = halves(128, 128)
  for (const [v, sign] of [[-100, -1], [100, 1]] as const) {
    const out = await run({ vignette: v }, 8, 8, flat, 8, 8)
    expect((out[0] - 128) * sign).toBeGreaterThan(40)
    expect(Math.abs(out[(3 * 8 + 3) * 4] - 128)).toBeLessThanOrEqual(1)
  }
})
