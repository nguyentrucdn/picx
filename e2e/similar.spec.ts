import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdir, mkdtemp, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let win: Page

/** A textured synthetic "photo": random circles and lines from a seed. */
function sceneSvg(seed: number, w = 900, h = 600): Buffer {
  let s = seed
  const r = (): number => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  const shapes: string[] = []
  for (let i = 0; i < 60; i++) {
    const c = `rgb(${Math.floor(r() * 255)},${Math.floor(r() * 255)},${Math.floor(r() * 255)})`
    shapes.push(`<circle cx="${r() * w}" cy="${r() * h}" r="${10 + r() * 80}" fill="${c}"/>`)
    shapes.push(`<line x1="${r() * w}" y1="${r() * h}" x2="${r() * w}" y2="${r() * h}" stroke="${c}" stroke-width="4"/>`)
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#5a6070"/>${shapes.join('')}</svg>`)
}

async function analyzeAndWait(): Promise<void> {
  await expect.poll(() => win.evaluate(() => window.picx.getAnalysisStatus().then((s) => s.state)), { timeout: 120_000 }).toBe('idle')
}

test.beforeAll(async () => {
  const lib = await mkdtemp(join(tmpdir(), 'picx-sim-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-sim-ud-'))
  await mkdir(lib, { recursive: true })
  const a = await sharp(sceneSvg(11)).jpeg({ quality: 92 }).toBuffer()
  await sharp(a).toFile(join(lib, 'a_sharp.jpg'))
  await sharp(a).blur(4).toFile(join(lib, 'a_blur.jpg'))
  await sharp(a).extract({ left: 20, top: 14, width: 860, height: 572 }).resize(900, 600).toFile(join(lib, 'a_crop.jpg'))
  const b = await sharp(sceneSvg(222)).jpeg().toBuffer()
  await sharp(b).toFile(join(lib, 'b.jpg'))
  await sharp(b).resize(600, 400).toFile(join(lib, 'b_small.jpg'))
  await sharp(sceneSvg(3333)).jpeg().toFile(join(lib, 'c.jpg'))
  // Separate the three scenes in time (hours apart) so only true near-duplicates group: CLIP sees all
  // synthetic abstract images as one kind of scene, and "same scene" grouping uses a 2-minute window.
  const t0 = new Date(2026, 10, 1, 9).getTime()
  const at = async (f: string, hours: number): Promise<void> => {
    const d = new Date(t0 + hours * 3_600_000)
    await utimes(join(lib, f), d, d)
  }
  for (const f of ['a_sharp.jpg', 'a_blur.jpg', 'a_crop.jpg']) await at(f, 0)
  for (const f of ['b.jpg', 'b_small.jpg']) await at(f, 3)
  await at('c.jpg', 6)
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await expect(win.getByTestId('tile')).toHaveCount(6)
})

test.afterAll(async () => {
  await app?.close()
})

test('analysis groups near-duplicates and stacks them in the grid', async () => {
  await win.evaluate(() => window.picx.analyze({ kind: 'library' }, 'auto'))
  await expect.poll(() => win.evaluate(() => window.picx.countGroups({})), { timeout: 120_000 }).toBe(2)
  await analyzeAndWait()
  await expect(win.getByTestId('tile')).toHaveCount(3)
  await expect.poll(async () => (await win.getByTestId('stack-badge').allInnerTexts()).sort()).toEqual(['▣ 2', '▣ 3'])
})

test('the Library can show one photo per group or every photo, and remembers the choice', async () => {
  const tiles = win.getByTestId('tile')
  const toggle = win.getByRole('checkbox', { name: 'Group similar photos' })
  const library = win.locator('.sidebar').getByText('Library')
  await expect(toggle).toBeChecked()
  await expect(win.locator('[data-testid="tile"][title="a_sharp.jpg"]')).toHaveCount(1) // the best pick stands for its group
  await expect(win.locator('[data-testid="tile"][title="a_blur.jpg"]')).toHaveCount(0)

  await toggle.uncheck()
  await expect(tiles).toHaveCount(6)
  await expect(win.locator('.tile.stacked')).toHaveCount(0)
  await win.locator('.sidebar').getByText('Settings').click()
  await library.click()
  await expect(toggle).not.toBeChecked()
  await win.reload()
  await expect(toggle).not.toBeChecked()
  await expect(tiles).toHaveCount(6)

  // opening a folder doesn't change the Library's choice, and folders always show every photo
  await toggle.check()
  await expect(tiles).toHaveCount(3)
  await win.locator('.sidebar').getByText('Folders').click()
  await win.locator('.dir-name').first().click()
  await expect(tiles).toHaveCount(6)
  await expect(toggle).toHaveCount(0)
  await library.click()
  await expect(tiles).toHaveCount(3)
  await expect(win.locator('.tile.stacked')).toHaveCount(2)
})

test('the sharp original is the best pick, and review decisions work', async () => {
  const three = win.getByTestId('stack-badge').filter({ hasText: '▣ 3' })
  await three.click()
  await expect(win.getByTestId('review')).toBeVisible()
  const best = win.getByTestId('member').first()
  await expect(best).toContainText('a_sharp.jpg')
  await expect(win.getByTestId('best-reason')).toContainText('sharpest')
  await win.keyboard.press('ArrowRight')
  await win.keyboard.press('x')
  await expect(win.getByTestId('member').nth(1).locator('.chip')).toHaveText('Reject')
  await win.keyboard.press('a')
  await expect.poll(() => win.evaluate(() => window.picx.rejectedIds().then((r) => r.length))).toBe(2)
  await expect.poll(() => win.evaluate(() => window.picx.countGroups({ needsReview: true }))).toBe(1)
})

test('group together and strictness changes regroup', async () => {
  await win.locator('.sidebar').getByText('Library').click()
  const tiles = win.getByTestId('tile')
  await expect(tiles).toHaveCount(3)
  const names = await tiles.evaluateAll((els) => els.map((e) => e.getAttribute('title')))
  const c = names.indexOf('c.jpg')
  const b = names.findIndex((n) => n?.startsWith('b'))
  await tiles.nth(c).click()
  await tiles.nth(b).click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] })
  await win.getByRole('button', { name: 'Group together' }).click()
  // c joins b's pair: one edited group of 3 next to the a-group.
  await expect
    .poll(() => win.evaluate(() => window.picx.listGroups({}, 0, 10).then((gs) => gs.map((g) => `${g.size}${g.edited ? 'e' : ''}`).sort())), { timeout: 60_000 })
    .toEqual(['3', '3e'])
  await win.locator('.sidebar').getByText('Similar').click()
  await win.getByRole('button', { name: 'Strict' }).click()
  await analyzeAndWait()
  expect(await win.evaluate(() => window.picx.getStrictness())).toBe('strict')
  expect(await win.evaluate(() => window.picx.countGroups({}))).toBeGreaterThanOrEqual(1)
})

const tile = (name: string) => win.locator(`[data-testid="tile"][title="${name}"]`)
const focused = () => win.locator('[data-testid="member"].focus .name')
const back = (to: string) => win.getByRole('button', { name: `Back to ${to}` })
const groupOnly = (on: boolean) => win.getByRole('checkbox', { name: 'Group similar photos' }).setChecked(on)

test('from the Library, a selected photo leads to its group and back again', async () => {
  await win.locator('.sidebar').getByText('Library').click()
  await groupOnly(false)
  await expect(win.getByTestId('tile')).toHaveCount(6)
  const reviewGroup = win.getByRole('button', { name: 'Review group' })
  await tile('b_small.jpg').click()
  await reviewGroup.click()
  await expect(focused()).toHaveText('b_small.jpg') // the photo you came from is the one in focus
  await back('Library').click()
  await expect(win.getByTestId('tile')).toHaveCount(6)

  // the badge on a photo does the same
  await tile('a_blur.jpg').getByTestId('stack-badge').click()
  await expect(focused()).toHaveText('a_blur.jpg')
  // leaving through the sidebar forgets the way back
  await win.locator('.sidebar').getByText('Library').click()
  await win.locator('.sidebar').getByText('Similar').click()
  await expect(win.getByTestId('review')).toBeVisible()
  await expect(win.getByRole('button', { name: /^Back to/ })).toHaveCount(0)
})

test('from a folder, the photo viewer leads to the group and back to that folder', async () => {
  await win.locator('.sidebar').getByText('Folders').click()
  await win.locator('.dir-name').first().click()
  await tile('a_crop.jpg').dblclick()
  await win.getByTestId('viewer').getByRole('button', { name: 'Review group' }).click()
  await expect(win.getByTestId('viewer')).toHaveCount(0)
  await expect(focused()).toHaveText('a_crop.jpg')
  await back('Folders').click()
  await expect(win.locator('.sidebar .nav.active')).toContainText('Folders')
  await expect(win.getByTestId('tile')).toHaveCount(6)
})

test('changing a group keeps you on it; once it is gone you are back where you came from', async () => {
  await win.locator('.sidebar').getByText('Library').click()
  await groupOnly(false)
  await tile('c.jpg').click()
  await win.getByRole('button', { name: 'Review group' }).click()
  await expect(win.getByTestId('member')).toHaveCount(3)
  await expect(focused()).toHaveText('c.jpg')
  await win.getByRole('button', { name: 'Remove from group' }).click()
  await expect(win.getByTestId('member')).toHaveCount(2, { timeout: 30_000 })
  await expect(win.locator('[data-testid="member"] .name').filter({ hasText: /^b/ })).toHaveCount(2)

  await win.getByRole('button', { name: 'Ungroup' }).click()
  await expect(win.getByTestId('grid')).toBeVisible({ timeout: 30_000 })
  await expect(win.getByTestId('tile')).toHaveCount(6)
  await tile('c.jpg').click()
  await expect(win.getByRole('button', { name: 'Move to trash' })).toBeVisible()
  await expect(win.getByRole('button', { name: 'Review group' })).toHaveCount(0) // no longer in a group
})

test('accepting the pick of a group opened from the Library returns to the Library', async () => {
  await tile('a_blur.jpg').getByTestId('stack-badge').click()
  await win.getByRole('button', { name: 'Accept pick' }).click()
  await expect(win.getByTestId('grid')).toBeVisible()
})
