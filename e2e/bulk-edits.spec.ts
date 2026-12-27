import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { copyFile, mkdtemp, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import { DEFAULT_EDITS, lookOf } from '../src/shared/edits'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page

const tile = (n: string): ReturnType<Page['locator']> =>
  win.locator(`[data-testid="tile"][title="${n}"]`)
const idOf = (n: string): Promise<number> =>
  win.evaluate(
    (nm) =>
      window.picx
        .queryMedia({ sort: 'taken_asc', text: nm }, 0, 9)
        .then((r) => r.find((m) => m.name === nm)!.id),
    n
  )
const edits = async (n: string): Promise<Record<string, unknown> | null> =>
  win.evaluate(
    (id) =>
      window.picx
        .getEdits(id)
        .then((e) => (e?.params as unknown as Record<string, unknown>) ?? null),
    await idOf(n)
  )
export const media = async (n: string): Promise<{ rating: number; flag: string }> =>
  win.evaluate(
    (id) => window.picx.getMedia(id).then((m) => ({ rating: m!.rating, flag: m!.flag })),
    await idOf(n)
  )
/** Open ⋯ and click through these entries (a submenu's label, then its entry). */
const choose = async (...path: string[]): Promise<void> => {
  await win.getByLabel('More', { exact: true }).last().click()
  for (const label of path)
    await win.locator('.menu').getByRole('button', { name: label, exact: true }).click()
}
const select = async (...names: string[]): Promise<void> => {
  await tile(names[0]).click()
  for (const n of names.slice(1)) await tile(n).click({ modifiers: ['ControlOrMeta'] })
}
const note = (text: string): ReturnType<Page['locator']> => win.getByText(text, { exact: true })

test.beforeAll(async () => {
  const lib = await mkdtemp(join(tmpdir(), 'picx-bulk-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-bulk-ud-'))
  for (const [i, n] of ['a.jpg', 'b.jpg', 'c.jpg'].entries()) {
    await sharp({
      create: {
        width: 300,
        height: 200,
        channels: 3,
        background: { r: 40 + i * 60, g: 90, b: 140 }
      }
    })
      .jpeg()
      .toFile(join(lib, n))
    const d = new Date(2026, 5, 1, 9, i)
    await utimes(join(lib, n), d, d)
  }
  await copyFile(resolve('e2e/fixtures/clip.webm'), join(lib, 'v.webm'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await skipWithoutWebGL(win)
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.locator('[data-testid="tile"] img')).toHaveCount(4, { timeout: 30_000 })
})
test.afterAll(async () => {
  await app?.close()
})

test('no presets yet', async () => {
  await select('a.jpg')
  await choose('Apply preset')
  await expect(win.locator('.menu').getByRole('button', { name: 'No presets yet' })).toBeDisabled()
  await win.keyboard.press('Escape')
  await win.mouse.click(5, 5)
})

test('apply a preset to a selection; videos are left out', async () => {
  await win.evaluate((look) => window.picx.savePresets([{ name: 'Crisp', look } as never]), {
    ...lookOf(DEFAULT_EDITS),
    sharpness: 40
  })
  await select('a.jpg', 'b.jpg', 'v.webm')
  await choose('Apply preset', 'Crisp')
  await expect(note('2 photos changed.')).toBeVisible({ timeout: 15_000 })
  for (const n of ['a.jpg', 'b.jpg']) expect(await edits(n)).toMatchObject({ sharpness: 40 })
})

test('rotate right twice and flip', async () => {
  await select('a.jpg', 'c.jpg')
  await choose('Rotate right')
  await expect(note('2 photos changed.')).toBeVisible({ timeout: 15_000 })
  await choose('Rotate right')
  await expect.poll(async () => (await edits('c.jpg'))?.rotate90).toBe(2)
  await choose('Flip horizontal')
  await expect.poll(async () => (await edits('c.jpg'))?.flipH).toBe(true)
  expect(await edits('c.jpg')).toEqual({ ...DEFAULT_EDITS, rotate90: 2, flipH: true })
  expect(await edits('a.jpg')).toMatchObject({ sharpness: 40, rotate90: 2, flipH: true })
})

test('undo the last bulk change', async () => {
  await choose('Undo Flip horizontal (2 photos)')
  await expect(note('2 photos put back')).toBeVisible({ timeout: 15_000 })
  expect(await edits('c.jpg')).toEqual({ ...DEFAULT_EDITS, rotate90: 2 })
  await win.getByLabel('More', { exact: true }).last().click()
  await expect(win.locator('.menu').getByRole('button', { name: /^Undo / })).toHaveCount(0)
  await win.mouse.click(5, 5)
})

test('undo skips a photo edited since', async () => {
  await select('a.jpg')
  await choose('Copy edits')
  await select('b.jpg', 'c.jpg')
  await choose('Paste edits')
  await win.getByTestId('confirm-ok').click()
  await expect(note('2 photos changed.')).toBeVisible({ timeout: 15_000 })
  // b is changed by hand afterwards
  const id = await idOf('b.jpg')
  const preview = [
    ...(await sharp({ create: { width: 10, height: 10, channels: 3, background: '#888' } })
      .jpeg()
      .toBuffer())
  ]
  await win.evaluate(
    async ([i, b]) => {
      const e = await window.picx.getEdits(i as number)
      await window.picx.saveEdits(
        i as number,
        { ...e!.params, exposure: 0.5 },
        new Uint8Array(b as number[])
      )
    },
    [id, preview] as const
  )
  await select('c.jpg')
  await choose('Undo Paste edits (2 photos)')
  await expect(note('1 photo put back; 1 edited since was left as it is.')).toBeVisible({
    timeout: 15_000
  })
  expect(await edits('b.jpg')).toMatchObject({ exposure: 0.5 })
  expect(await edits('c.jpg')).toEqual({ ...DEFAULT_EDITS, rotate90: 2 })
})

test('undo back to no edits', async () => {
  await select('c.jpg')
  await choose('Remove edits')
  await win.getByTestId('confirm-ok').click()
  await expect.poll(() => edits('c.jpg')).toBeNull()
  await choose('Rotate right')
  await expect.poll(async () => (await edits('c.jpg'))?.rotate90).toBe(1)
  await choose('Undo Rotate right (1 photo)')
  await expect(note('1 photo put back')).toBeVisible({ timeout: 15_000 })
  expect(await edits('c.jpg')).toBeNull()
})

test('rate and flag by menu', async () => {
  await select('a.jpg', 'b.jpg', 'v.webm')
  await choose('Rate', '4 stars')
  await expect(note('3 items rated 4 stars')).toBeVisible()
  for (const n of ['a.jpg', 'b.jpg', 'v.webm']) expect((await media(n)).rating).toBe(4)
  await choose('Flag', 'Pick')
  await expect(note('3 items flagged Pick')).toBeVisible()
  for (const n of ['a.jpg', 'b.jpg', 'v.webm']) expect((await media(n)).flag).toBe('pick')
  await choose('Flag', 'No flag')
  await expect(note('3 items unflagged')).toBeVisible()
})

test('rate and flag by keys', async () => {
  await select('a.jpg', 'b.jpg')
  await win.keyboard.press('2')
  await expect.poll(async () => (await media('b.jpg')).rating).toBe(2)
  expect((await media('a.jpg')).rating).toBe(2)
  await win.keyboard.press('x')
  await expect.poll(async () => (await media('a.jpg')).flag).toBe('reject')
  await win.keyboard.press('u')
  await expect.poll(async () => (await media('a.jpg')).flag).toBe('none')
  await win.keyboard.press('0')
  await expect.poll(async () => (await media('a.jpg')).rating).toBe(0)
  expect((await media('v.webm')).rating).toBe(4) // not selected
  await win.getByTestId('search').click()
  await win.keyboard.press('3')
  await win.waitForTimeout(300)
  expect((await media('a.jpg')).rating).toBe(0) // typing, not rating
  await win.getByTestId('search').fill('')
})
