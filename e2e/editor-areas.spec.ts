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
  const lib = await mkdtemp(join(tmpdir(), 'picx-area-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-area-ud-'))
  await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 128, g: 128, b: 128 } } }).jpeg({ quality: 95 }).toFile(join(lib, 'grey.jpg'))
  app = await electron.launch({ args: [resolve('out/main/index.js')], env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' } })
  win = await app.firstWindow()
  await skipWithoutWebGL(win)
  await win.setViewportSize({ width: 1400, height: 900 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  id = await win.evaluate(() => window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10).then((r) => r[0].id))
  await win.getByTestId('tile').first().dblclick()
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
  await win.getByRole('tab', { name: 'Areas' }).click()
})

test.afterAll(async () => {
  await app?.close()
})

/** Mean brightness of a horizontal band of the preview (0 = top, 1 = bottom). */
const band = (y: number): Promise<number> =>
  win.getByTestId('editor-canvas').evaluate((c: HTMLCanvasElement, at) => {
    const t = document.createElement('canvas')
    t.width = c.width
    t.height = c.height
    const g = t.getContext('2d')!
    g.drawImage(c, 0, 0)
    const row = Math.min(c.height - 4, Math.floor(at * c.height))
    const d = g.getImageData(0, row, c.width, 3).data
    let s = 0
    for (let i = 0; i < d.length; i += 4) s += d[i]
    return s / (d.length / 4)
  }, y)
const panel = () => win.locator('.editor-panel')
const saved = () => win.evaluate((i) => window.picx.getEdits(i).then((e) => e?.params ?? null), id)

test('add a gradient and darken it: the top darkens, the bottom stays', async () => {
  await panel().getByRole('button', { name: '+ Gradient' }).click()
  await expect(panel().getByTestId('area-item')).toHaveCount(1)
  await panel().getByTestId('area-exposure').locator('input').fill('-150')
  await expect.poll(() => band(0.02)).toBeLessThan(90)
  expect(Math.abs((await band(0.95)) - 128)).toBeLessThan(6)
})

test('rename, hide and delete an area, with undo', async () => {
  const item = panel().getByTestId('area-item').first()
  await item.getByTestId('area-name').dblclick()
  await item.getByRole('textbox').fill('Sky')
  await win.keyboard.press('Enter')
  await expect(item).toContainText('Sky')
  await item.getByRole('button', { name: 'Hide' }).click()
  await expect.poll(() => band(0.02)).toBeGreaterThan(120)
  await item.getByRole('button', { name: 'Show' }).click()
  await expect.poll(() => band(0.02)).toBeLessThan(90)
  await item.getByRole('button', { name: 'Delete area' }).click()
  await expect(panel().getByTestId('area-item')).toHaveCount(0)
  await win.keyboard.press('ControlOrMeta+z')
  await expect(panel().getByTestId('area-item')).toHaveCount(1)
})

test("drag a radial area's centre", async () => {
  await panel().getByRole('button', { name: '+ Radial' }).click()
  const centre = win.getByTestId('radial-centre')
  const b = (await centre.boundingBox())!
  await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await win.mouse.down()
  await win.mouse.move(b.x + b.width / 2 - 120, b.y + b.height / 2, { steps: 6 })
  await win.mouse.up()
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
  const p = (await saved())!
  expect(p.areas).toHaveLength(2)
  expect(p.areas[0].name).toBe('Sky')
  expect(p.areas[1].kind).toBe('radial')
  expect(p.areas[1].radial!.cx).toBeLessThan(0.4)
})

test('a brush adds to an area', async () => {
  await win.getByTestId('edit').click()
  await win.getByRole('tab', { name: 'Areas' }).click()
  await panel().getByRole('button', { name: '+ Brush' }).click()
  const c = (await win.getByTestId('editor-canvas').boundingBox())!
  await win.mouse.move(c.x + c.width * 0.1, c.y + c.height * 0.5)
  await win.mouse.down()
  await win.mouse.move(c.x + c.width * 0.3, c.y + c.height * 0.5, { steps: 6 })
  await win.mouse.up()
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
  const p = (await saved())!
  expect(p.areas[2].kind).toBe('brush')
  expect(p.areas[2].strokes.add).toHaveLength(1)
})
