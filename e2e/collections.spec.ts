import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { readdir, mkdtemp } from 'fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import type {} from '../src/preload/index.d'
import { pictures, pretendAnalyzed } from './content'

let app: ElectronApplication
let win: Page
let ud: string
let lib: string

const DOGS = ['d1.jpg', 'd2.jpg', 'd3.jpg', 'd4.jpg', 'd5.jpg']
const tiles = () => win.getByTestId('tile')
const tile = (n: string) => win.locator(`[data-testid="tile"][title="${n}"]`)
const sidebar = (n: string) => win.locator('.sidebar').getByText(n)
const card = (n: string) => win.locator('.album-card').filter({ has: win.locator('.name', { hasText: n }) })
const grouping = () => win.getByRole('checkbox', { name: 'Group similar photos' })

async function launch(): Promise<void> {
  app = await electron.launch({ args: [resolve('out/main/index.js')], env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' } })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
}

test.beforeAll(async () => {
  ud = await mkdtemp(join(tmpdir(), 'picx-col-ud-'))
  lib = await pictures([...DOGS, 'bridge.jpg', 'other.jpg'])
  await launch()
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await expect(tiles()).toHaveCount(7)
  pretendAnalyzed(ud, { ...Object.fromEntries(DOGS.map((d) => [d, 'dog'])), 'bridge.jpg': 'bridge' })
})

test.afterAll(async () => {
  await app?.close()
})

test('a topic with 5 photos appears by itself, even with automatic analysis off', async () => {
  await sidebar('Collections').click()
  await expect(card('Dogs')).toBeVisible({ timeout: 30_000 })
  await expect(card('Dogs').locator('.n')).toHaveText('5')
  await expect(card('Bridges')).toHaveCount(0) // only one photo
  await expect(card('Dogs').getByTitle('Delete collection')).toHaveCount(0)
  await card('Dogs').locator('.cover').click()
  await expect(tiles()).toHaveCount(5)
})

test('a photo taken out stays out after a restart, its file untouched, until put back', async () => {
  await tile('d1.jpg').click()
  await win.getByRole('button', { name: 'Not in this collection' }).click()
  await expect(tiles()).toHaveCount(4)
  expect((await readdir(lib)).length).toBe(7)
  await app.close()
  await launch()
  await sidebar('Collections').click()
  await expect(card('Dogs').locator('.n')).toHaveText('4', { timeout: 30_000 }) // listed though under 5: it has a removed photo
  await win.waitForTimeout(4000) // the refresh that opening the screen asked for
  await expect(card('Dogs').locator('.n')).toHaveText('4')
  await card('Dogs').locator('.cover').click()
  await expect(tile('d1.jpg')).toHaveCount(0)
  await win.getByRole('button', { name: 'Removed photos (1)' }).click()
  await expect(tiles()).toHaveCount(1)
  await tile('d1.jpg').click()
  await win.getByRole('button', { name: 'Put back' }).click()
  await win.getByTitle('Back').click()
  await expect(tiles()).toHaveCount(5)
  await expect(win.getByRole('button', { name: /Removed photos/ })).toHaveCount(0)
})

test('from the viewer, only photos in the collection can be taken out', async () => {
  await tile('d2.jpg').dblclick()
  const out = win.locator('.viewer').getByRole('button', { name: 'Not in this collection' })
  await expect(out).toBeVisible()
  const name = win.locator('.viewer-bar .name')
  await win.locator('[data-testid="strip-item"][title="bridge.jpg"]').click()
  await expect(name).toHaveText('bridge.jpg')
  await expect(out).toHaveCount(0)
  await win.locator('[data-testid="strip-item"][title="d3.jpg"]').click()
  await out.click()
  await expect(out).toHaveCount(0)
  await win.keyboard.press('Escape')
  await expect(tiles()).toHaveCount(4)
  await win.evaluate(async () => {
    const c = (await window.picx.listCollections()).find((x) => x.name === 'Dogs')!
    const [m] = await window.picx.queryMedia({ sort: 'taken_desc', removedFrom: c.id }, 0, 1)
    await window.picx.putBackInCollection(c.id, [m.id])
  })
  await expect(tiles()).toHaveCount(5)
})

test('with grouping on, taking out a stack takes out all its photos', async () => {
  const db = new DatabaseSync(join(ud, 'library.db'))
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec("INSERT INTO groups (id, created_at) SELECT id, 0 FROM media WHERE name = 'd4.jpg'")
  db.exec("INSERT INTO group_members (media_id, group_id, rank, best, score) SELECT m.id, (SELECT id FROM groups), 1, m.name = 'd4.jpg', 1 FROM media m WHERE name IN ('d4.jpg', 'd5.jpg')")
  db.exec('INSERT INTO group_best (group_id, media_id) SELECT id, id FROM groups')
  db.close()
  await sidebar('Collections').click()
  await card('Dogs').locator('.cover').click()
  await expect(grouping()).toBeChecked()
  await expect(tiles()).toHaveCount(4)
  // in the viewer, the stack's other photos are in the collection too
  await tile('d4.jpg').dblclick()
  const out = win.locator('.viewer').getByRole('button', { name: 'Not in this collection' })
  await expect(out).toBeVisible()
  await win.locator('[data-testid="strip-item"][title="d5.jpg"]').click()
  await expect(win.locator('.viewer-bar .name')).toHaveText('d5.jpg')
  await expect(out).toBeVisible()
  await win.locator('[data-testid="strip-item"][title="bridge.jpg"]').click()
  await expect(out).toHaveCount(0)
  await win.keyboard.press('Escape')
  await tile('d4.jpg').click()
  await win.getByRole('button', { name: 'Not in this collection' }).click()
  await expect(tiles()).toHaveCount(3)
  await grouping().uncheck()
  await expect(tiles()).toHaveCount(3)
  await win.getByRole('button', { name: 'Removed photos (2)' }).click()
  await expect(tiles()).toHaveCount(2)
  await win.getByTitle('Back').click()
  await expect(win.locator('h1')).toHaveText('Dogs')
  await win.getByTitle('Back').click()
})

test('rename, hide and show again; a saved search can be deleted without losing photos', async () => {
  await card('Dogs').getByTitle('Rename').click()
  await win.locator('.album-card form input').fill('Pups')
  await win.keyboard.press('Enter')
  await expect(card('Pups')).toBeVisible()
  await card('Pups').getByTitle('Hide').click()
  await expect(card('Pups')).toHaveCount(0)
  await win.getByRole('button', { name: 'Show hidden (1)' }).click()
  await card('Pups').getByTitle('Show again').click()
  await expect(win.getByRole('button', { name: /hidden/ })).toHaveCount(0)
  await expect(card('Pups')).toBeVisible()

  await sidebar('Library').click()
  await win.getByTestId('search').fill('bridge over water')
  await win.getByRole('button', { name: 'Save as collection' }).click({ timeout: 30_000 })
  await win.getByPlaceholder('Collection name').press('Enter')
  await expect(win.getByText('Saved in Collections')).toBeVisible()
  await sidebar('Collections').click()
  await expect(card('bridge over water').locator('.n')).toHaveText('1')
  await card('bridge over water').getByTitle('Delete collection').click()
  await win.locator('dialog[open]').getByRole('button', { name: 'Delete collection' }).click()
  await expect(card('bridge over water')).toHaveCount(0)
  expect((await readdir(lib)).length).toBe(7)
  await sidebar('Library').click()
  await grouping().uncheck()
  await expect(tiles()).toHaveCount(7)
})
