import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdir, mkdtemp, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve, sep } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let win: Page
let lib: string

const tiles = () => win.getByTestId('tile')
const node = (label: string) => win.getByTestId('dir-node').filter({ has: win.locator(`.dir-name:text-is("${label}")`) })

test.beforeAll(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-fd-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-fd-ud-'))
  await mkdir(join(lib, 'trip', 'day2'), { recursive: true })
  await mkdir(join(lib, 'other'))
  await mkdir(join(lib, 'years', '2024'), { recursive: true })
  const files = ['a.jpg', 'trip/b.jpg', 'trip/day2/c.jpg', 'trip/day2/c2.jpg', 'other/d.jpg', 'years/2024/y.jpg']
  for (const [i, f] of files.entries()) {
    await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 30 * i, g: 100, b: 140 } } }).jpeg().toFile(join(lib, f))
    const t = new Date(2026, 4, 1, 9, i)
    await utimes(join(lib, f), t, t)
  }
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await expect(tiles()).toHaveCount(6)
})

test.afterAll(async () => {
  await app?.close()
})

test('the folder tree shows subfolders with counts; a folder shows its own photos, or everything below it', async () => {
  await win.locator('.sidebar').getByText('Folders').click()
  const root = win.getByTestId('dir-node').first()
  await root.locator('.dir-name').click()
  await expect(tiles()).toHaveCount(1) // a.jpg
  await expect(node('trip')).toBeVisible()
  await expect(node('other')).toContainText('1')
  await node('trip').locator('.dir-name').click()
  await expect(tiles()).toHaveCount(1)
  await expect(tiles().first()).toHaveAttribute('title', 'b.jpg')
  await expect(node('day2')).toContainText('2')
  await win.getByLabel('Include subfolders').check()
  await expect(tiles()).toHaveCount(3)
  await win.getByLabel('Include subfolders').uncheck()
  await node('day2').locator('.dir-name').click()
  await expect(tiles()).toHaveCount(2)
  await expect(node('day2')).toHaveClass(/selected/)
})

test('Show folder in the viewer opens that photo’s folder with the photo selected', async () => {
  await win.locator('.sidebar').getByText('Library').click()
  await win.locator('[data-testid="tile"][title="c2.jpg"]').dblclick()
  await expect(win.locator('.viewer-bar .name')).toHaveText('c2.jpg')
  await win.getByRole('button', { name: 'Show folder' }).click()
  await expect(win.getByTestId('viewer')).toHaveCount(0)
  await expect(node('day2')).toHaveClass(/selected/)
  await expect(tiles()).toHaveCount(2)
  await expect(win.locator('[data-testid="tile"][title="c2.jpg"]')).toHaveClass(/selected/)
  // and with the keyboard
  await win.locator('.sidebar').getByText('Library').click()
  await win.locator('[data-testid="tile"][title="b.jpg"]').dblclick()
  await win.keyboard.press('g')
  await expect(node('trip')).toHaveClass(/selected/)
  await expect(tiles()).toHaveCount(1)
})

test('a folder that only holds subfolders shows what is below it', async () => {
  await win.locator('.sidebar').getByText('Folders').click()
  await node('years').locator('.dir-name').click()
  await expect(tiles()).toHaveCount(1)
  await expect(win.getByLabel('Include subfolders')).toBeChecked()
  await expect(node('trip')).toContainText('3') // counts include subfolders
})

test('switching folders starts fresh: no leftover search text', async () => {
  await node('trip').locator('.dir-name').click()
  const search = win.getByPlaceholder(/Search/)
  await search.fill('zzz')
  await expect(tiles()).toHaveCount(0)
  await node('other').locator('.dir-name').click()
  await expect(search).toHaveValue('')
  await expect(tiles()).toHaveCount(1)
})

test('folders and photos open in the system file manager', async () => {
  // record instead of opening Finder / Explorer
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { opened: string[] }
    g.opened = []
    shell.openPath = async (p: string) => (g.opened.push(`open:${p}`), '')
    shell.showItemInFolder = (p: string) => void g.opened.push(`reveal:${p}`)
  })
  const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
  const fm = process.platform === 'darwin' ? 'Finder' : process.platform === 'win32' ? 'Explorer' : 'file manager'

  await win.locator('.sidebar').getByText('Folders').click()
  await node('trip').hover()
  await node('trip').getByRole('button', { name: `Open in ${fm}` }).click()
  await expect.poll(opened).toEqual([`open:${join(lib, 'trip')}${sep}`])

  await node('day2').locator('.dir-name').click()
  await win.locator('.toolbar').getByRole('button', { name: `Open in ${fm}` }).click()
  await expect.poll(opened).toHaveLength(2)
  expect((await opened())[1]).toBe(`open:${join(lib, 'trip', 'day2')}${sep}`)

  await win.locator('[data-testid="tile"][title="c.jpg"]').dblclick()
  await win.getByRole('button', { name: `Show in ${fm}` }).click()
  await expect.poll(opened).toHaveLength(3)
  expect((await opened())[2]).toBe(`reveal:${join(lib, 'trip', 'day2', 'c.jpg')}`)
  await win.keyboard.press('Escape')

  // the main process refuses anything outside the library
  const err = await win.evaluate(async (id) => window.picx.openFolder(id, '/etc/').then(() => 'opened', (e) => String(e)), (await win.evaluate(() => window.picx.listFolders()))[0].id)
  expect(err).toContain('PICX_NOT_FOUND')
})

test('folder management (add / remove) is still on the Folders screen', async () => {
  await win.locator('.sidebar').getByText('Folders').click()
  await expect(win.getByRole('button', { name: 'Add folder' })).toBeVisible()
  await win.getByTestId('dir-node').first().hover()
  await expect(win.getByRole('button', { name: 'Remove from library' })).toBeVisible()
})
