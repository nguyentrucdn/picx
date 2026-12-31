import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdtemp, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let win: Page
let ud: string

const names = (): Promise<(string | null)[]> => win.getByTestId('tile').evaluateAll((els) => els.map((e) => e.getAttribute('title')))
const sort = (): Locator => win.getByTestId('sort')
const sidebar = (n: string): Locator => win.locator('.sidebar').getByText(n)

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 800 })
}

test.beforeAll(async () => {
  const lib = await mkdtemp(join(tmpdir(), 'picx-sort-lib-'))
  ud = await mkdtemp(join(tmpdir(), 'picx-sort-ud-'))
  // by date (newest first): b, c, a; by size (largest first): c, a, b
  for (const [name, width, month] of [['a', 600, 1], ['b', 300, 5], ['c', 1200, 3]] as const) {
    const p = join(lib, `${name}.jpg`)
    await sharp({ create: { width, height: width, channels: 3, background: '#46a' } }).jpeg().toFile(p)
    const d = new Date(2026, month, 1, 12)
    await utimes(p, d, d)
  }
  await launch()
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 60_000 })
  await win.evaluate(async () => {
    const byName = await window.picx.queryMedia({ sort: 'name_asc' }, 0, 9)
    const album = await window.picx.createAlbum('Trip')
    await window.picx.addToAlbum(album.id, [byName[2].id, byName[1].id, byName[0].id])
  })
})
test.afterAll(async () => {
  await app.close()
})

test('the library sorts, with months only by date, and remembers the order', async () => {
  await expect.poll(names).toEqual(['b.jpg', 'c.jpg', 'a.jpg'])
  await expect(win.locator('.grid-header')).toHaveCount(3)
  await sort().selectOption('name_asc')
  await expect.poll(names).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
  await expect(win.locator('.grid-header')).toHaveCount(0)
  await sort().selectOption('size_desc')
  await expect.poll(names).toEqual(['c.jpg', 'a.jpg', 'b.jpg'])

  await app.close()
  await launch()
  await expect(sort()).toHaveValue('size_desc')
  await expect.poll(names).toEqual(['c.jpg', 'a.jpg', 'b.jpg'])
})

test('an album keeps its own order until it is sorted, apart from the library', async () => {
  await sidebar('Albums').click()
  await win.locator('.cover').first().click()
  await expect(sort()).toHaveValue('album')
  await expect.poll(names).toEqual(['c.jpg', 'b.jpg', 'a.jpg'])
  await sort().selectOption('taken_asc')
  await expect.poll(names).toEqual(['a.jpg', 'c.jpg', 'b.jpg'])
  await expect(win.locator('.grid-header')).toHaveCount(3)
  await sidebar('Library').click()
  await expect(sort()).toHaveValue('size_desc')
})
