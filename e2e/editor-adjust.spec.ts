import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let id: number

test.beforeAll(async () => {
  const lib = await mkdtemp(join(tmpdir(), 'picx-adj-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-adj-ud-'))
  // left half orange, right half blue
  const blue = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 30, g: 60, b: 230 } } }).png().toBuffer()
  await sharp({ create: { width: 400, height: 200, channels: 3, background: { r: 240, g: 130, b: 20 } } })
    .composite([{ input: blue, left: 200, top: 0 }])
    .jpeg({ quality: 95 })
    .toFile(join(lib, 'two.jpg'))
  app = await electron.launch({ args: [resolve('out/main/index.js')], env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' } })
  win = await app.firstWindow()
  await skipWithoutWebGL(win)
  await win.setViewportSize({ width: 1400, height: 900 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  id = await win.evaluate(() => window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10).then((r) => r[0].id))
  await win.evaluate(() => localStorage.clear())
})

test.afterAll(async () => {
  await app?.close()
})

/** Mean colour of the left or right half of the editor's preview. */
const half = (side: 'left' | 'right'): Promise<number[]> =>
  win.getByTestId('editor-canvas').evaluate((c: HTMLCanvasElement, s) => {
    const t = document.createElement('canvas')
    t.width = c.width
    t.height = c.height
    const g = t.getContext('2d')!
    g.drawImage(c, 0, 0)
    const x0 = s === 'left' ? 0 : Math.floor(c.width / 2) + 2
    const d = g.getImageData(x0, 0, Math.floor(c.width / 2) - 2, c.height).data
    const sum = [0, 0, 0]
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k]
    return sum.map((v) => v / (d.length / 4))
  }, side)

async function open(): Promise<void> {
  if (!(await win.getByTestId('editor').isVisible())) {
    if (!(await win.getByTestId('viewer').isVisible())) await win.getByTestId('tile').first().dblclick()
    await win.getByTestId('edit').click()
  }
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
  await win.getByRole('tab', { name: 'Adjust' }).click()
}
const section = async (name: string) => {
  const s = win.locator('details.panel-section', { has: win.locator('summary', { hasText: name }) })
  if (!(await s.evaluate((d: HTMLDetailsElement) => d.open))) await s.locator('summary').click()
  return s
}
const done = async () => {
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
}
const saved = () => win.evaluate((i) => window.picx.getEdits(i).then((e) => e?.params ?? null), id)

test('dragging a curve point changes the preview, and undo restores it', async () => {
  await open()
  const before = await half('left')
  await section('Curves')
  const graph = win.getByTestId('curves')
  await graph.scrollIntoViewIfNeeded()
  const box = (await graph.boundingBox())!
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await win.mouse.down()
  await win.mouse.move(box.x + box.width / 2, box.y + box.height * 0.2, { steps: 5 })
  await win.mouse.up()
  await expect.poll(async () => (await half('left'))[1]).toBeGreaterThan(before[1] + 20)
  await win.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await half('left'))[1]).toBeLessThan(before[1] + 4)
  await win.keyboard.press('ControlOrMeta+Shift+z')
  await expect(graph.locator('[data-testid=curve-point]')).toHaveCount(3)
})

test('double-click removes a point; the red channel has its own curve', async () => {
  const graph = win.getByTestId('curves')
  await graph.locator('[data-testid=curve-point]').nth(1).dblclick()
  await expect(graph.locator('[data-testid=curve-point]')).toHaveCount(2)
  await win.getByRole('button', { name: 'Red', exact: true }).click()
  await graph.scrollIntoViewIfNeeded()
  const box = (await graph.boundingBox())!
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await win.mouse.down()
  await win.mouse.move(box.x + box.width / 2, box.y + box.height * 0.9, { steps: 5 })
  await win.mouse.up()
  await done()
  const p = (await saved())!
  expect(p.curves.rgb).toEqual([[0, 0], [1, 1]])
  expect(p.curves.r.length).toBe(3)
})

test('a hue slider changes only that hue', async () => {
  await open()
  await win.locator('.viewer-bar').getByRole('button', { name: 'Reset' }).click()
  const s = await section('Colour by hue')
  const [l0, r0] = [await half('left'), await half('right')]
  await s.getByRole('button', { name: 'Blue' }).click()
  await s.getByTestId('hue-s').locator('input').fill('-100')
  await expect.poll(async () => { const [r, g, b] = await half('right'); return Math.max(r, g, b) - Math.min(r, g, b) }).toBeLessThan(40)
  const l1 = await half('left')
  for (let k = 0; k < 3; k++) expect(Math.abs(l1[k] - l0[k])).toBeLessThan(3)
  expect(r0[2]).toBeGreaterThan(150)
})

test('grain and border are saved', async () => {
  const s = await section('Effects')
  await s.getByTestId('grain-amount').locator('input').fill('40')
  await s.getByTestId('border-width').locator('input').fill('5')
  await s.getByRole('button', { name: 'Black border' }).click()
  await done()
  const p = (await saved())!
  expect(p.grain.amount).toBe(40)
  expect(p.border).toEqual({ width: 5, color: '#000000' })
})

test('the B&W film look makes the photo grey and adds grain', async () => {
  await open()
  await section('Presets')
  await win.getByRole('button', { name: 'B&W film' }).click()
  await expect.poll(async () => { const [r, g, b] = await half('left'); return Math.max(r, g, b) - Math.min(r, g, b) }).toBeLessThan(6)
  await done()
  expect((await saved())!.grain.amount).toBeGreaterThan(0)
})
