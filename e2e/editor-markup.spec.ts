import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let lib: string
let id: number

test.beforeAll(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-mark-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-mark-ud-'))
  await sharp({
    create: { width: 600, height: 400, channels: 3, background: { r: 128, g: 128, b: 128 } }
  })
    .jpeg({ quality: 95 })
    .toFile(join(lib, 'grey.jpg'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await skipWithoutWebGL(win)
  await win.setViewportSize({ width: 1400, height: 900 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  id = await win.evaluate(() =>
    window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10).then((r) => r[0].id)
  )
  await win.getByTestId('tile').first().dblclick()
  await openMarkup()
})

test.afterAll(async () => {
  await app?.close()
})

const openMarkup = async (): Promise<void> => {
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
  await win.getByRole('tab', { name: 'Markup' }).click()
}
const panel = () => win.locator('.editor-panel')
const saved = () => win.evaluate((i) => window.picx.getEdits(i).then((e) => e?.params ?? null), id)
const photo = async () => (await win.getByTestId('editor-canvas').boundingBox())!
const drag = async (from: [number, number], to: [number, number]): Promise<void> => {
  await win.mouse.move(...from)
  await win.mouse.down()
  await win.mouse.move(...to, { steps: 8 })
  await win.mouse.up()
}
const middle = async (testId: string): Promise<[number, number]> => {
  const b = (await win.getByTestId(testId).boundingBox())!
  return [b.x + b.width / 2, b.y + b.height / 2]
}

test('draw a line; it is saved and exported', async () => {
  await panel().getByTestId('tool-draw').click()
  const c = await photo()
  await drag(
    [c.x + c.width * 0.2, c.y + c.height * 0.25],
    [c.x + c.width * 0.8, c.y + c.height * 0.25]
  )
  await expect(panel().getByTestId('mark')).toHaveCount(1)
  await expect(panel().getByTestId('mark')).toContainText('Drawing')
  await win.keyboard.press('Escape') // the pen off
  await expect(win.getByTestId('tool-overlay')).toHaveCount(0)
})

test('a sticker can be moved, resized, turned and removed, with undo', async () => {
  await panel().getByRole('button', { name: 'grinning face', exact: true }).click()
  await expect(win.getByTestId('sticker')).toHaveCount(1)
  const [x, y] = await middle('sticker')
  await drag([x, y], [x + 100, y + 40])
  await drag(
    await middle('sticker-resize'),
    [...(await middle('sticker-resize'))].map((v) => v + 40) as [number, number]
  )
  const [rx, ry] = await middle('sticker-rotate')
  await drag([rx, ry], [rx + 80, ry + 30])
  await win.getByRole('button', { name: 'Remove sticker' }).click()
  await expect(win.getByTestId('sticker')).toHaveCount(0)
  await win.keyboard.press('ControlOrMeta+z')
  await expect(win.getByTestId('sticker')).toHaveCount(1)
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
  const p = (await saved())!
  expect(p.marks.map((m) => m.type)).toEqual(['draw'])
  expect(p.marks[0].pts!.length).toBeGreaterThan(3)
  expect(p.stickers).toHaveLength(1)
  const s = p.stickers[0]
  expect(s).toMatchObject({ kind: 'emoji', id: '😀' })
  expect(s.x).toBeGreaterThan(0.6)
  expect(s.y).toBeGreaterThan(0.55)
  expect(s.size).toBeGreaterThan(0.2)
  expect(Math.abs(s.angle)).toBeGreaterThan(10)
})

test('stickers and drawings show in the exported file', async () => {
  await openMarkup()
  await win.getByRole('button', { name: 'Export…' }).click()
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText('Saved as grey-edited.jpg', {
    timeout: 20_000
  })
  await win.getByRole('button', { name: 'Close', exact: true }).click()
  const s = (await saved())!.stickers[0]
  const out = join(lib, 'grey-edited.jpg')
  const at = async (x: number, y: number, w: number, h: number) =>
    sharp(await sharp(out).extract({ left: x, top: y, width: w, height: h }).toBuffer()).stats()
  const line = await at(290, 96, 20, 8) // the drawing, across the top quarter
  expect(line.channels[0].mean - line.channels[2].mean).toBeGreaterThan(80) // red
  const sticker = await at(Math.round(s.x * 600) - 20, Math.round(s.y * 400) - 20, 40, 40)
  expect(Math.max(...sticker.channels.map((ch) => Math.abs(ch.mean - 128)))).toBeGreaterThan(30)
  const plain = await at(20, 340, 40, 40)
  expect(Math.abs(plain.channels[0].mean - 128)).toBeLessThan(6)
})

test('only drawable emoji are listed', async () => {
  // an entry no font can draw (a private-use character), slipped in before the picker first opens
  await win.evaluate(() => {
    ;(window as unknown as { picxTestEmoji: unknown }).picxTestEmoji = [
      { e: '\u{F0000}', n: 'nothing to see', g: 'Smileys' }
    ]
  })
  await win.getByRole('tab', { name: 'Adjust' }).click()
  await win.getByRole('tab', { name: 'Markup' }).click()
  await panel().getByRole('searchbox', { name: 'Search stickers' }).fill('nothing to see')
  await expect(panel().getByText('No stickers found')).toBeVisible()
  await panel().getByRole('searchbox', { name: 'Search stickers' }).fill('grinning face')
  await expect(panel().getByRole('button', { name: 'grinning face', exact: true })).toBeVisible()
})

test('search "cat" finds 🐱', async () => {
  await panel().getByRole('searchbox', { name: 'Search stickers' }).fill('cat')
  await expect(panel().getByRole('button', { name: 'cat face', exact: true })).toHaveText('🐱')
})

test('recent stickers come first', async () => {
  await panel().getByRole('button', { name: 'cat face', exact: true }).click()
  await panel().getByRole('searchbox', { name: 'Search stickers' }).fill('')
  const recent = panel().getByTestId('recent-stickers')
  await expect(recent.getByRole('button').first()).toHaveAccessibleName('cat face')
  await expect(recent.getByRole('button').nth(1)).toHaveAccessibleName('grinning face')
})
