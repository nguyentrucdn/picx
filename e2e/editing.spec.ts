import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { copyFile, mkdtemp, readFile, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let lib: string
let ud: string

const tile = (n: string) => win.locator(`[data-testid="tile"][title="${n}"]`)
const value = (n: string): Promise<string> => win.getByTestId(`slider-${n}`).locator('input').inputValue()
const tab = (name: string) => win.getByRole('tab', { name }).click()
const set = (n: string, v: string) => win.getByTestId(`slider-${n}`).locator('input').fill(v)
const idOf = (n: string): Promise<number> => win.evaluate((nm) => window.picx.queryMedia({ sort: 'taken_asc', text: nm }, 0, 9).then((r) => r.find((m) => m.name === nm)!.id), n)
const edits = async (n: string) => win.evaluate((id) => window.picx.getEdits(id).then((e) => e?.params ?? null), await idOf(n))
const choose = async (label: string): Promise<void> => {
  await win.getByLabel('More', { exact: true }).last().click()
  await win.locator('.menu').getByText(label, { exact: true }).click()
}

async function launch(): Promise<void> {
  app = await electron.launch({ args: [resolve('out/main/index.js')], env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' } })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
}
async function openEditor(n: string): Promise<void> {
  await tile(n).click()
  await win.getByTestId('edit-selection').click()
  await expect(win.getByTestId('editor-done')).toBeEnabled()
}
const done = async (): Promise<void> => {
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
}

test.beforeAll(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-edit-lib-'))
  ud = await mkdtemp(join(tmpdir(), 'picx-edit-ud-'))
  // dark, hazy gradients
  const px = Buffer.alloc(300 * 200 * 3, 0).map((_, i) => 30 + Math.floor(((Math.floor(i / 3) % 300) / 300) * 80))
  for (const [i, n] of ['a.jpg', 'b.jpg', 'c.jpg'].entries()) {
    await sharp(px, { raw: { width: 300, height: 200, channels: 3 } }).jpeg({ quality: 95 - i }).toFile(join(lib, n))
    const d = new Date(2026, 5, 1, 9, i)
    await utimes(join(lib, n), d, d)
  }
  await copyFile(resolve('e2e/fixtures/clip.webm'), join(lib, 'v.webm'))
  await launch()
  await skipWithoutWebGL(win)
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.locator('[data-testid="tile"] img')).toHaveCount(4, { timeout: 30_000 })
  await win.getByText('Group similar photos').click()
})
test.afterAll(async () => {
  await app?.close()
})

test('Auto brightens a dark photo in one step; its own presets and the histogram', async () => {
  const before = await readFile(join(lib, 'a.jpg'))
  await openEditor('a.jpg')
  await expect.poll(() => win.getByTestId('histogram').evaluate((c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(0, 0, 256, 64).data.some((v) => v > 0))).toBe(true)
  await win.getByText('Auto', { exact: false }).first().click()
  expect(Number(await value('exposure'))).toBeGreaterThan(0.2)
  await win.getByText('Undo').click()
  expect(await value('exposure')).toBe('0')
  await set('contrast', '15')
  await set('sharpness', '40')
  await win.getByText('+ Save as preset').click()
  await win.getByPlaceholder('Preset name').fill('Crisp')
  await win.keyboard.press('Enter')
  await expect(win.locator('.my-preset')).toHaveText(/Crisp/)
  await win.getByText('Reset', { exact: true }).click()
  expect(await value('sharpness')).toBe('0')
  await win.getByRole('button', { name: 'Crisp', exact: true }).click()
  expect([await value('contrast'), await value('sharpness')]).toEqual(['15', '40'])
  await tab('Crop')
  await win.getByTitle('Rotate right', { exact: true }).click()
  await done()
  expect(await edits('a.jpg')).toMatchObject({ contrast: 15, sharpness: 40, rotate90: 1 })
  expect(await readFile(join(lib, 'a.jpg'))).toEqual(before)
})

test('edits are copied to many photos: the look, not the rotation; videos are left out', async () => {
  await tile('a.jpg').click()
  await choose('Copy edits')
  await expect(win.getByText('Edits copied')).toBeVisible()
  await tile('b.jpg').click()
  await tile('c.jpg').click({ modifiers: ['ControlOrMeta'] })
  await tile('v.webm').click({ modifiers: ['ControlOrMeta'] })
  await choose('Paste edits')
  await expect(win.getByText('2 photos changed.')).toBeVisible({ timeout: 15_000 })
  for (const n of ['b.jpg', 'c.jpg']) expect(await edits(n)).toMatchObject({ contrast: 15, sharpness: 40, rotate90: 0 })
  await expect(win.getByTestId('edited-badge')).toHaveCount(3)
})

test('replacing edits asks first; Auto-fix and Remove edits work on a selection', async () => {
  await tile('b.jpg').click()
  await choose('Auto-fix')
  await expect(win.locator('dialog')).toContainText('already has edits')
  await win.getByText('Cancel').click()
  expect(await edits('b.jpg')).toMatchObject({ sharpness: 40 })
  await choose('Auto-fix')
  await win.getByTestId('confirm-ok').click()
  await expect.poll(async () => (await edits('b.jpg'))?.sharpness).toBe(0)
  expect((await edits('b.jpg'))!.exposure).toBeGreaterThan(0.2)
  await choose('Remove edits')
  await win.getByTestId('confirm-ok').click()
  await expect.poll(() => edits('b.jpg')).toBeNull()
})

test('presets and copied edits are still there after a restart', async () => {
  await app.close()
  await launch()
  await openEditor('b.jpg')
  await expect(win.locator('.my-preset')).toHaveText(/Crisp/)
  await win.getByText('Paste edits').click()
  expect(await value('sharpness')).toBe('40')
  await win.getByLabel('Delete preset Crisp').click()
  await expect(win.locator('.my-preset')).toHaveCount(0)
  await win.getByText('Cancel').click()
  await win.getByTestId('confirm-ok').click()
})

/** Average colour of a part (0–1) of a rendered photo. */
async function colour(n: string, x: number, y: number, w = 0.04, h = 0.04): Promise<number[]> {
  const id = await idOf(n)
  const jpg = Buffer.from(
    await win.evaluate(async (i) => {
      const e = await window.picx.getEdits(i)
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.src = `picx://preview/${i}?v=${e?.version ?? 0}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      c.getContext('2d')!.drawImage(img, 0, 0)
      return c.toDataURL('image/png').split(',')[1]
    }, id),
    'base64'
  )
  const m = await sharp(jpg).metadata()
  const s = await sharp(jpg).extract({ left: Math.round(x * m.width!), top: Math.round(y * m.height!), width: Math.max(1, Math.round(w * m.width!)), height: Math.max(1, Math.round(h * m.height!)) }).toBuffer()
  return (await sharp(s).stats()).channels.slice(0, 3).map((c) => Math.round(c.mean))
}
const click = async (x: number, y: number): Promise<void> => {
  const b = (await win.getByTestId('tool-overlay').boundingBox())!
  await win.mouse.click(b.x + b.width * x, b.y + b.height * y)
}
const drag = async (x1: number, y1: number, x2: number, y2: number): Promise<void> => {
  const b = (await win.getByTestId('tool-overlay').boundingBox())!
  await win.mouse.move(b.x + b.width * x1, b.y + b.height * y1)
  await win.mouse.down()
  await win.mouse.move(b.x + b.width * x2, b.y + b.height * y2, { steps: 8 })
  await win.mouse.up()
}

test.describe('retouching', () => {
  test.beforeAll(async () => {
    // a plain grey wall with a black spot at 30 %, 50 % and a red pupil at 70 %, 50 %
    const svg = `<svg width="800" height="600"><rect width="800" height="600" fill="#909090"/><circle cx="240" cy="300" r="9" fill="#000"/><circle cx="560" cy="300" r="12" fill="#d02028"/></svg>`
    await sharp(Buffer.from(svg)).jpeg({ quality: 98 }).toFile(join(lib, 'wall.jpg'))
    await expect(tile('wall.jpg').locator('img')).toBeVisible({ timeout: 20_000 })
  })

  test('spots and red eyes are fixed, brushes lighten and darken; undo works; the original stays', async () => {
    const before = await readFile(join(lib, 'wall.jpg'))
    await openEditor('wall.jpg')
    await tab('Retouch')
    await win.getByTestId('tool-spot').click()
    await win.getByLabel('Brush size').fill('22')
    await click(0.3, 0.5)
    await win.getByTestId('tool-eye').click()
    await click(0.7, 0.5)
    await win.getByTestId('tool-lighten').click()
    await drag(0.1, 0.2, 0.3, 0.2)
    await win.getByTestId('tool-darken').click()
    await drag(0.1, 0.8, 0.3, 0.8)
    await drag(0.6, 0.8, 0.9, 0.8)
    await win.getByText('Undo').click() // the last stroke only
    await win.keyboard.press('Escape') // leaves the tool, not the editor
    await expect(win.getByTestId('tool-overlay')).toHaveCount(0)
    await expect(win.getByTestId('editor')).toBeVisible()
    await done()
    const near = (a: number[], b: number): void => a.forEach((v) => expect(Math.abs(v - b)).toBeLessThan(8))
    near(await colour('wall.jpg', 0.29, 0.49, 0.02, 0.02), 144)
    const eye = await colour('wall.jpg', 0.695, 0.495, 0.01, 0.01)
    expect(eye[0]).toBeLessThan(80)
    expect((await colour('wall.jpg', 0.2, 0.19, 0.02, 0.02))[0]).toBeGreaterThan(160)
    expect((await colour('wall.jpg', 0.2, 0.79, 0.02, 0.02))[0]).toBeLessThan(130)
    near(await colour('wall.jpg', 0.75, 0.79, 0.02, 0.02), 144)
    near(await colour('wall.jpg', 0.5, 0.5, 0.02, 0.02), 144)
    expect(await readFile(join(lib, 'wall.jpg'))).toEqual(before)
  })

  test('retouching stays in place when the photo is cropped, turned and pasted onto', async () => {
    await openEditor('wall.jpg')
    await tab('Crop')
    await win.getByTitle('Rotate right', { exact: true }).click()
    await win.getByText('Paste edits').click()
    await done()
    expect(await edits('wall.jpg')).toMatchObject({ rotate90: 1, spots: [{}], eyes: [{}] })
    // the fixed spot, now at 50 %, 30 % of the turned photo
    for (const v of await colour('wall.jpg', 0.49, 0.29, 0.02, 0.02)) expect(v).toBeGreaterThan(100)
    await openEditor('wall.jpg')
    await tab('Retouch')
    await win.getByText('Remove all retouching').click()
    await tab('Crop')
    await win.getByTitle('Rotate left', { exact: true }).click()
    await win.getByText('Reset', { exact: true }).click()
    await done()
    expect(await edits('wall.jpg')).toBeNull()
    expect((await colour('wall.jpg', 0.295, 0.495, 0.01, 0.01))[0]).toBeLessThan(20)
  })

  test('markup is drawn on what’s saved and exported, and can be taken off', async () => {
    await openEditor('wall.jpg')
    await tab('Markup')
    await win.getByTestId('tool-box').click()
    await drag(0.4, 0.4, 0.6, 0.6)
    await win.getByTestId('tool-arrow').click()
    await win.getByLabel('Colour #0a84ff').click()
    await drag(0.1, 0.9, 0.4, 0.9)
    await win.getByTestId('tool-hide').click()
    await drag(0.25, 0.4, 0.35, 0.6)
    await win.getByTestId('tool-text').click()
    await click(0.05, 0.05)
    await win.getByLabel('Text', { exact: true }).fill('Hello')
    await win.keyboard.press('Enter')
    await expect(win.getByTestId('mark')).toHaveCount(4)
    await done()
    const red = await colour('wall.jpg', 0.45, 0.398, 0.1, 0.004)
    expect(red[0]).toBeGreaterThan(red[1] + 60)
    const blue = await colour('wall.jpg', 0.2, 0.898, 0.1, 0.004)
    expect(blue[2]).toBeGreaterThan(blue[0] + 60)
    expect((await colour('wall.jpg', 0.295, 0.495, 0.01, 0.01))[0]).toBeGreaterThan(60) // the black spot can't be made out
    const text = await colour('wall.jpg', 0.05, 0.055, 0.08, 0.04)
    expect(Math.max(...text) - Math.min(...text)).toBeGreaterThan(5)
    // full-size export has it too
    await openEditor('wall.jpg')
    await win.getByText('Export…').click()
    await win.getByTestId('export-go').click()
    await expect(win.locator('dialog')).toContainText(/wall-edited/, { timeout: 20_000 })
    const px = await sharp(join(lib, 'wall-edited.jpg')).extract({ left: 400, top: 239, width: 40, height: 2 }).toBuffer()
    const ch = (await sharp(px).stats()).channels
    expect(ch[0].mean).toBeGreaterThan(ch[1].mean + 60)
    await win.locator('dialog').getByRole('button', { name: /Close|Done/ }).click()
    for (let i = 4; i > 0; i--) await win.getByTestId('mark').first().click()
    await expect(win.getByTestId('mark')).toHaveCount(0)
    await done()
    expect(await edits('wall.jpg')).toBeNull()
  })

  test('leaning is corrected without empty corners', async () => {
    await openEditor('wall.jpg')
    await tab('Crop')
    await set('perspV', '80')
    await set('perspH', '-40')
    await done()
    for (const [x, y] of [[0, 0], [0.96, 0], [0, 0.96], [0.96, 0.96]]) expect((await colour('wall.jpg', x, y))[0]).toBeGreaterThan(130)
    await tile('wall.jpg').click()
    await choose('Remove edits')
    await win.getByTestId('confirm-ok').click()
    await expect.poll(() => edits('wall.jpg')).toBeNull()
  })
})
