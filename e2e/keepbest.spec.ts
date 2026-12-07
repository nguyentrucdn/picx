import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readdir, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let win: Page
let lib: string
let trash: string

function sceneSvg(seed: number, w = 900, h = 600): Buffer {
  let s = seed
  const r = (): number => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  const shapes: string[] = []
  for (let i = 0; i < 60; i++) {
    const c = `rgb(${Math.floor(r() * 255)},${Math.floor(r() * 255)},${Math.floor(r() * 255)})`
    shapes.push(`<circle cx="${r() * w}" cy="${r() * h}" r="${10 + r() * 80}" fill="${c}"/>`)
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#5a6070"/>${shapes.join('')}</svg>`)
}

test.beforeAll(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-kb-lib-'))
  trash = await mkdtemp(join(tmpdir(), 'picx-kb-trash-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-kb-ud-'))
  const a = await sharp(sceneSvg(11)).jpeg({ quality: 92 }).toBuffer()
  await sharp(a).toFile(join(lib, 'a_sharp.jpg'))
  await sharp(a).blur(4).toFile(join(lib, 'a_blur.jpg'))
  await sharp(a).blur(2).toFile(join(lib, 'a_soft.jpg'))
  const b = await sharp(sceneSvg(222)).jpeg().toBuffer()
  await sharp(b).toFile(join(lib, 'b.jpg'))
  await sharp(b).blur(4).toFile(join(lib, 'b_blur.jpg'))
  const t0 = new Date(2026, 10, 1, 9).getTime()
  for (const [f, h] of [['a_sharp.jpg', 0], ['a_blur.jpg', 0], ['a_soft.jpg', 0], ['b.jpg', 3], ['b_blur.jpg', 3]] as const) {
    const d = new Date(t0 + h * 3_600_000)
    await utimes(join(lib, f), d, d)
  }
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0', PICX_TEST_TRASH_DIR: trash }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await win.evaluate(() => window.picx.analyze({ kind: 'library' }, 'auto'))
  await expect.poll(() => win.evaluate(() => window.picx.countGroups({})), { timeout: 120_000 }).toBe(2)
  await expect.poll(() => win.evaluate(() => window.picx.getAnalysisStatus().then((s) => s.state)), { timeout: 120_000 }).toBe('idle')
})

test.afterAll(async () => {
  await app?.close()
})

test('keep best, delete others in one group spares the best and Keep-marked photos', async () => {
  await win.locator('.sidebar').getByText('Similar').click()
  await win.getByRole('button', { name: 'All groups' }).click()
  await win.getByTestId('group-card').filter({ hasText: '3 photos' }).click()
  await expect(win.getByTestId('member')).toHaveCount(3)
  await expect(win.getByTestId('member').first()).toContainText('a_sharp.jpg')
  await win.keyboard.press('ArrowRight')
  await win.keyboard.press('k') // keep the second one
  await expect(win.getByTestId('member').nth(1).locator('.chip')).toHaveText('Keep')
  await win.getByRole('button', { name: 'Keep best, delete others' }).click()
  await expect(win.locator('dialog[open] h3')).toHaveText('Move 1 photo from 1 group to the trash?')
  await expect(win.locator('dialog[open]')).toContainText('The best photo and any you marked Keep stay.')
  await win.getByTestId('confirm-ok').click()
  await expect(win.locator('dialog[open]')).toHaveCount(0)
  expect(await readdir(trash)).toHaveLength(1)
  const left = (await readdir(lib)).filter((f) => f.startsWith('a_'))
  expect(left).toHaveLength(2)
  expect(left).toContain('a_sharp.jpg')
})

test('keep best in every group moves the rest and lists them in the Trash log', async () => {
  await win.getByRole('button', { name: 'More actions' }).click()
  await win.getByRole('button', { name: 'Keep best in every group, delete the others' }).click()
  await expect(win.locator('dialog[open] h3')).toHaveText('Move 1 photo from 1 group to the trash?')
  await win.getByTestId('confirm-ok').click()
  await expect(win.locator('dialog[open]')).toHaveCount(0)
  expect((await readdir(trash)).sort()).toHaveLength(2)
  expect((await readdir(lib)).sort()).toEqual(expect.arrayContaining(['a_sharp.jpg', 'b.jpg']))
  expect(await readdir(lib)).not.toContain('b_blur.jpg')
  expect(await win.evaluate(() => window.picx.listTrashLog().then((l) => l.length))).toBe(2)
})

test('with nothing left to delete, the menu says so and moves nothing', async () => {
  await win.getByRole('button', { name: 'More actions' }).click()
  await win.getByRole('button', { name: 'Keep best in every group, delete the others' }).click()
  await expect(win.locator('dialog[open]')).toContainText('Nothing to delete')
  await win.getByTestId('confirm-ok').click()
  expect(await readdir(trash)).toHaveLength(2)
  // with every group reviewed, "To review" is empty but the menu (which covers every group) still works
  await win.evaluate(async () => {
    const gs = await window.picx.listGroups({}, 0, 50)
    for (const g of gs) {
      const d = await window.picx.getGroup(g.id)
      await window.picx.setDecision(d!.members.map((m) => m.item.id), 'keep')
    }
  })
  await win.getByRole('button', { name: 'To review' }).click()
  await expect(win.getByTestId('similar-empty')).toBeVisible()
  await expect(win.getByRole('button', { name: 'More actions' })).toBeEnabled()
})
