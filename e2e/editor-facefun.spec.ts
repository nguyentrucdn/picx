import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { copyFile, mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
const ids: Record<string, number> = {}

test.beforeAll(async () => {
  const lib = await mkdtemp(join(tmpdir(), 'picx-fun-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-fun-ud-'))
  await copyFile(resolve('engine/tests/fixtures/face.jpg'), join(lib, 'face.jpg')) // NASA, public domain
  await sharp({
    create: { width: 600, height: 400, channels: 3, background: { r: 128, g: 128, b: 128 } }
  })
    .jpeg()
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
  for (const m of await win.evaluate(() => window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10)))
    ids[m.name] = m.id
})

test.afterAll(async () => {
  await app?.close()
})

const open = async (name: string): Promise<void> => {
  await win.locator(`[data-testid="tile"][title="${name}"]`).dblclick()
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
  await win.getByRole('tab', { name: 'Markup' }).click()
}
const close = async (): Promise<void> => {
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
  await win.keyboard.press('Escape')
}
const panel = () => win.locator('.editor-panel')
const glasses = () => panel().getByRole('button', { name: 'Round glasses' })
const centreOf = async (testId: string): Promise<[number, number]> => {
  const b = (await win.getByTestId(testId).first().boundingBox())!
  return [b.x + b.width / 2, b.y + b.height / 2]
}

test('round glasses land between the eyes', async () => {
  await open('face.jpg')
  await glasses().click()
  await expect(win.getByTestId('sticker')).toHaveCount(1, { timeout: 60_000 })
  await expect(glasses()).toHaveAttribute('aria-pressed', 'true')
  const [face] = await win.evaluate((i) => window.picx.findFaces(String(i)), ids['face.jpg'])
  const c = (await win.getByTestId('editor-canvas').boundingBox())!
  const [re, le] = face.points
  const eyes = [c.x + ((re[0] + le[0]) / 2) * c.width, c.y + ((re[1] + le[1]) / 2) * c.height]
  const [x, y] = await centreOf('sticker')
  const eyeGap = Math.hypot((le[0] - re[0]) * c.width, (le[1] - re[1]) * c.height)
  expect(Math.hypot(x - eyes[0], y - eyes[1])).toBeLessThan(eyeGap * 0.2)
  // and it is drawn there
  const drawn = await win.locator('.marks-canvas').evaluate((m: HTMLCanvasElement) => {
    const d = m.getContext('2d')!.getImageData(0, 0, m.width, m.height).data
    let n = 0
    for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++
    return n
  })
  expect(drawn).toBeGreaterThan(100)
})

test('tapping again removes them', async () => {
  await glasses().click()
  await expect(win.getByTestId('sticker')).toHaveCount(0)
  await expect(glasses()).toHaveAttribute('aria-pressed', 'false')
  await win.keyboard.press('ControlOrMeta+z')
  await expect(win.getByTestId('sticker')).toHaveCount(1)
  await close()
  const p = await win.evaluate(
    (i) => window.picx.getEdits(i).then((e) => e!.params),
    ids['face.jpg']
  )
  expect(p.stickers.map((s) => [s.kind, s.id])).toEqual([['art', 'glasses-round']])
})

test('no faces: a note and one in the middle', async () => {
  await open('grey.jpg')
  await panel().getByRole('button', { name: 'Crown', exact: true }).click()
  await expect(win.getByText('No faces found; drag it where you like')).toBeVisible({
    timeout: 60_000
  })
  await expect(win.getByTestId('sticker')).toHaveCount(1)
  const c = (await win.getByTestId('editor-canvas').boundingBox())!
  const [x, y] = await centreOf('sticker')
  expect(Math.abs(x - (c.x + c.width / 2))).toBeLessThan(3)
  expect(Math.abs(y - (c.y + c.height / 2))).toBeLessThan(3)
  await expect(win.getByTestId('sticker-resize')).toBeVisible() // picked, ready to move
})
