import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import type {} from '../src/preload/index.d'
import { pictures, pretendAnalyzed } from './content'

let app: ElectronApplication
let win: Page

const tiles = () => win.getByTestId('tile')
const titles = async (): Promise<(string | null)[]> => tiles().evaluateAll((els) => els.map((e) => e.getAttribute('title')))
const box = () => win.getByTestId('search')
const headings = () => win.locator('.grid-header > span')
const library = () => win.locator('.sidebar').getByText('Library')

async function launch(env: Record<string, string> = {}): Promise<string> {
  const ud = await mkdtemp(join(tmpdir(), 'picx-search-ud-'))
  const lib = await pictures(['one.jpg', 'two.jpg', 'three.jpg', 'beach.jpg'])
  app = await electron.launch({ args: [resolve('out/main/index.js')], env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0', ...env } })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await expect(tiles()).toHaveCount(4)
  return ud
}

test.afterEach(async () => {
  await app?.close()
})

test('search finds photos by name and by what is in them, and saves as a collection', async () => {
  const ud = await launch()
  pretendAnalyzed(ud, { 'one.jpg': 'beach', 'two.jpg': 'dog', 'beach.jpg': 'car' })

  // A content result arriving while a photo is open leaves that photo on screen. (The first search starts the engine.)
  await box().fill('beach')
  await expect(tiles().first()).toHaveAttribute('title', 'beach.jpg')
  await expect(tiles()).not.toHaveCount(4)
  await tiles().first().dblclick()
  const shown = win.locator('.viewer-bar .name')
  await expect(shown).toHaveText('beach.jpg')
  await win.waitForTimeout(6000)
  await expect(shown).toHaveText('beach.jpg')
  await win.keyboard.press('Escape')

  await expect(headings()).toHaveText(['Name matches (1)', 'Looks like “beach” (1)'], { timeout: 30_000 })
  expect(await titles()).toEqual(['beach.jpg', 'one.jpg'])
  await expect(win.getByText('1 photo not analyzed yet.')).toBeVisible()

  // Newer words win over an older search still running.
  await box().fill('dog')
  await win.waitForTimeout(320)
  await box().fill('beach ball')
  await win.waitForTimeout(320)
  await box().fill('dog')
  await expect(headings()).toHaveText(['Looks like “dog” (1)'], { timeout: 30_000 })
  await win.waitForTimeout(1500)
  expect(await titles()).toEqual(['two.jpg'])

  await win.getByRole('button', { name: 'Save as collection' }).click()
  const name = win.getByPlaceholder('Collection name')
  await expect(name).toHaveValue('dog')
  await name.fill('Rex')
  await name.press('Enter')
  await expect(win.getByText('Saved in Collections')).toBeVisible()
  expect(await win.evaluate(() => window.picx.listCollections())).toMatchObject([{ kind: 'search', name: 'Rex', count: 1 }])

  // Too short for content; odd words are fine.
  await box().fill('be')
  await expect(headings()).not.toContainText(['Looks like'])
  await box().fill('zz🎂%_')
  await expect(win.getByText('No matches.')).toBeVisible({ timeout: 30_000 })
  await box().fill('')
  await expect(tiles()).toHaveCount(4)
  await library().click()
})

test('without a working engine, search still finds names and says so', async () => {
  await launch({ PICX_ENGINE_CMD: JSON.stringify([process.execPath, '-e', 'process.exit(1)']) })
  await box().fill('beach')
  await expect(win.getByText('Content search isn’t available.')).toBeVisible({ timeout: 30_000 })
  await expect(tiles()).toHaveCount(1)
  await expect(tiles().first()).toHaveAttribute('title', 'beach.jpg')
})
