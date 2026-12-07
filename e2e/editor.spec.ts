import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page

/** Mean brightness and size of a picx:// image, measured in the page. */
function measure(src: string): Promise<{ w: number; h: number; mean: number }> {
  return win.evaluate(async (s) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = s
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2]
    return { w: c.width, h: c.height, mean: sum / (d.length / 4) / 3 }
  }, src)
}

const tileSrc = (): Promise<string | null> => win.getByTestId('tile').first().locator('img').getAttribute('src')

test.beforeAll(async () => {
  const lib = await mkdtemp(join(tmpdir(), 'picx-ed-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-ed-ud-'))
  await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 90, g: 100, b: 110 } } })
    .jpeg()
    .toFile(join(lib, 'scene.jpg'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await skipWithoutWebGL(win)
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await expect(win.getByTestId('tile')).toHaveCount(1)
})

test.afterAll(async () => {
  await app?.close()
})

test('edit, save, see the edited thumbnail, reopen with the same values', async () => {
  await expect(win.getByTestId('tile').first().locator('img')).toBeVisible({ timeout: 20_000 }) // thumbnail ready
  const before = await measure((await tileSrc())!)
  await win.getByTestId('tile').first().dblclick()
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor')).toBeVisible()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
  await win.getByTestId('slider-exposure').locator('input').fill('1.5')
  await win.getByTitle('Rotate right', { exact: true }).click()
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
  // the viewer shows the edited preview straight away
  await expect(win.locator('[data-testid=viewer] .stage img')).toHaveAttribute('src', /\?v=[1-9]/)
  await win.keyboard.press('Escape')
  await expect.poll(tileSrc).toMatch(/\?v=[1-9]/)
  const after = await measure((await tileSrc())!)
  expect(after.h).toBeGreaterThan(after.w) // rotated to portrait
  expect(after.mean).toBeGreaterThan(before.mean + 30) // brighter

  await win.getByTestId('tile').first().dblclick()
  await win.keyboard.press('e')
  await expect(win.getByTestId('editor')).toBeVisible()
  await expect(win.getByTestId('slider-exposure')).toContainText('1.50')
})

test('undo and redo a slider change', async () => {
  const sat = win.getByTestId('slider-saturation')
  await sat.locator('input').fill('-60')
  await sat.locator('input').dispatchEvent('pointerup')
  await expect(sat).toContainText('-60')
  await expect(win.getByTestId('editor')).toBeVisible()
  await win.keyboard.press('ControlOrMeta+z')
  await expect(win.getByTestId('editor')).toBeVisible()
  await expect(sat.locator('input')).toHaveValue('0')
  await win.keyboard.press('ControlOrMeta+Shift+z')
  await expect(sat.locator('input')).toHaveValue('-60')
  await win.waitForTimeout(500)
  await expect(win.getByTestId('editor')).toBeVisible()
})

test('a lost graphics context pauses the preview and restores on click', async () => {
  await win.getByTestId('editor-canvas').evaluate((c: HTMLCanvasElement) => {
    c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext()
  })
  const overlay = win.getByText('Preview paused — click to restore')
  await expect(overlay).toBeVisible()
  await overlay.click()
  await expect(overlay).toBeHidden()
  await expect(win.getByTestId('slider-saturation').locator('input')).toHaveValue('-60') // nothing lost
})

test('crop mode with an aspect, then cancel asks to discard', async () => {
  await win.keyboard.press('c')
  await expect(win.getByTestId('crop')).toBeVisible()
  await win.getByRole('button', { name: '1:1' }).click()
  const h = (await win.locator('.crop-handle.h-se').boundingBox())!
  await win.mouse.move(h.x + 7, h.y + 7)
  await win.mouse.down()
  await win.mouse.move(h.x - 60, h.y - 200, { steps: 5 })
  await win.mouse.up()
  await win.keyboard.press('Enter')
  await expect(win.getByTestId('crop')).toBeHidden()
  const box = await win.getByTestId('editor-canvas').boundingBox()
  expect(Math.abs(box!.width - box!.height)).toBeLessThan(3) // square crop
  await win.keyboard.press('Escape')
  await expect(win.getByText('Discard your changes?')).toBeVisible()
  await win.getByRole('button', { name: 'Discard' }).click()
  await expect(win.getByTestId('editor')).toBeHidden()
})

test('edited photos are badged and filterable, and revert restores the original', async () => {
  if (await win.getByTestId('viewer').isVisible()) await win.keyboard.press('Escape')
  await expect(win.getByTestId('edited-badge')).toHaveText('EDITED')
  await win.getByRole('button', { name: /Filters/ }).click()
  await win.getByTestId('filter-edited').selectOption('yes')
  await expect(win.getByTestId('tile')).toHaveCount(1)
  await win.getByRole('button', { name: 'Clear' }).click()

  await win.getByTestId('tile').first().dblclick()
  await expect(win.locator('[data-testid=viewer] .stage img')).toHaveAttribute('src', /preview\/\d+\?v=[1-9]/)
  await win.keyboard.press('i')
  await win.getByTestId('revert').click()
  await win.getByRole('button', { name: 'Revert', exact: true }).click()
  await expect(win.locator('[data-testid=viewer] .stage img')).toHaveAttribute('src', /original\//)
  await expect(win.getByTestId('revert')).toBeHidden()
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('edited-badge')).toHaveCount(0)
  await expect.poll(tileSrc).toMatch(/\?v=0$/)
  const m = await measure((await tileSrc())!)
  expect(m.w).toBeGreaterThan(m.h) // landscape again
})

test('edited thumbnails are rebuilt when the file changes on disk', async () => {
  await win.getByTestId('tile').first().dblclick()
  await win.getByTestId('edit').click()
  await win.getByTestId('slider-exposure').locator('input').fill('1')
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
  await win.keyboard.press('Escape')
  const id = Number((await tileSrc())!.match(/thumb\/(\d+)/)![1])
  const file = await win.evaluate((i) => window.picx.getMedia(i).then((m) => m!.path), id)
  // new content: a red photo
  await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 160, g: 20, b: 20 } } }).jpeg().toFile(file)
  await expect.poll(() => win.evaluate((i) => window.picx.getEdits(i).then((e) => e?.derivativesReady), id), { timeout: 30_000 }).toBe(false)
  const stale = await tileSrc()
  await win.getByTestId('tile').first().dblclick()
  await win.getByTestId('edit').click()
  await expect.poll(() => win.evaluate((i) => window.picx.getEdits(i).then((e) => e?.derivativesReady), id), { timeout: 20_000 }).toBe(true)
  await win.getByRole('button', { name: 'Cancel' }).click() // nothing changed: closes without asking
  await expect(win.getByTestId('editor')).toBeHidden()
  await win.keyboard.press('Escape')
  await expect.poll(tileSrc).not.toBe(stale)
  const m = await win.evaluate(async (s) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = s
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data
    return [d[0], d[1], d[2]]
  }, (await tileSrc())!)
  expect(m[0]).toBeGreaterThan(m[2] + 80) // the new red content, with the edit applied
  expect(m[0]).toBeGreaterThan(200) // brightened by exposure +1
})
