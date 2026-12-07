import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readdir } from 'fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import type {} from '../src/preload/index.d'
import { pictures } from './content'

let app: ElectronApplication
let win: Page
let ud: string
let lib: string

const NAMES = Array.from({ length: 9 }, (_, i) => `p${i}.jpg`)
const tiles = () => win.getByTestId('tile')
const tile = (n: string) => win.locator(`[data-testid="tile"][title="${n}"]`)
const sidebar = (n: string) => win.locator('.sidebar').getByText(n)
const person = (n: string) => win.getByTestId('person').filter({ hasText: n })
const people = () => win.getByTestId('person')

async function launch(): Promise<void> {
  app = await electron.launch({ args: [resolve('out/main/index.js')], env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' } })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
}

function db<T>(fn: (d: DatabaseSync) => T): T {
  const d = new DatabaseSync(join(ud, 'library.db'))
  try {
    d.exec('PRAGMA busy_timeout = 5000')
    return fn(d)
  } finally {
    d.close()
  }
}
const rows = (): number[] =>
  db((d) => ['faces', 'face_scans', 'people', 'person_faces', 'person_excluded'].map((t) => (d.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n))
const idle = () => expect.poll(() => win.evaluate(() => window.picx.getAnalysisStatus().then((s) => s.state)), { timeout: 120_000 }).toBe('idle')

/** Person `id` has a face in these photos. Faces of different people are unlike each other. */
function faces(id: number, photos: string[]): void {
  db((d) => {
    d.prepare('INSERT INTO people (id, created_at) VALUES (?, 0)').run(id)
    for (const p of photos) {
      const v = new Float32Array(128)
      v[id] = 1
      const r = d
        .prepare('INSERT INTO faces (media_id, content_hash, x, y, w, h, quality, clear, embedding) SELECT id, content_hash, 0.2, 0.2, 0.3, 0.3, 0.9, 1, ? FROM media WHERE name = ?')
        .run(new Uint8Array(v.buffer), p)
      d.prepare('INSERT INTO person_faces VALUES (?, ?)').run(r.lastInsertRowid, id)
    }
  })
}

test.beforeAll(async () => {
  ud = await mkdtemp(join(tmpdir(), 'picx-ppl-ud-'))
  lib = await pictures(NAMES)
  await launch()
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  await expect(tiles()).toHaveCount(9)
  // the plain test pictures all look alike to the analysis
  await win.getByRole('checkbox', { name: 'Group similar photos' }).uncheck()
})

test.afterAll(async () => {
  await app?.close()
})

test('People is off until asked for', async () => {
  await win.evaluate(() => window.picx.analyze({ kind: 'library' }, 'auto'))
  await idle()
  expect(rows()).toEqual([0, 0, 0, 0, 0])
  await sidebar('Collections').click()
  await expect(win.getByText('Find people in your photos.')).toBeVisible()
  await expect(win.getByText('Face data stays on this computer.')).toBeVisible()
  await win.getByRole('button', { name: 'Find people' }).click()
  await expect(win.getByText('No people found yet.')).toBeVisible()
  await idle()
  faces(1, NAMES.slice(0, 5))
  faces(2, NAMES.slice(3, 9))
  faces(3, NAMES.slice(0, 2)) // too few to show
  await sidebar('Library').click()
  await sidebar('Collections').click()
  await expect(people()).toHaveCount(2)
  await expect(people().nth(0).locator('.n')).toHaveText('6')
  await expect.poll(() => people().nth(0).locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(256)
})

test('naming a person; the same name offers to merge', async () => {
  await people().nth(0).getByRole('button', { name: 'Add name' }).click()
  await win.getByPlaceholder('Name').fill('Anna')
  await win.keyboard.press('Enter')
  await expect(person('Anna')).toHaveCount(1)
  await people().nth(1).getByRole('button', { name: 'Add name' }).click()
  await win.getByPlaceholder('Name').fill('anna ')
  await win.keyboard.press('Enter')
  const ask = win.locator('dialog[open]')
  await expect(ask).toContainText('Are they the same person?')
  await expect(ask.getByRole('button', { name: 'Keep both' })).toBeFocused() // a second Enter must not merge
  await win.keyboard.press('Enter')
  await expect(people()).toHaveCount(2)
  await people().nth(1).getByTitle('Rename').click()
  await win.getByPlaceholder('Name').fill('Ben')
  await win.keyboard.press('Enter')
  await expect(person('Ben').locator('.n')).toHaveText('5')
})

test('“Not this person” holds after a restart, until put back', async () => {
  await person('Ben').locator('.cover').click()
  await expect(win.locator('h1')).toHaveText('Ben')
  await expect(tiles()).toHaveCount(5)
  await tile('p0.jpg').click()
  await win.getByRole('button', { name: 'Not this person' }).click()
  await expect(tiles()).toHaveCount(4)
  expect((await readdir(lib)).length).toBe(9)
  await tile('p1.jpg').dblclick()
  const out = win.locator('.viewer').getByRole('button', { name: 'Not this person' })
  await expect(out).toBeVisible()
  await win.locator('[data-testid="strip-item"][title="p8.jpg"]').click()
  await expect(win.locator('.viewer-bar .name')).toHaveText('p8.jpg')
  await expect(out).toHaveCount(0)
  await win.keyboard.press('Escape')
  await win.evaluate(() => window.picx.analyze({ kind: 'library' }, 'regroup'))
  await idle()
  await app.close()
  await launch()
  await sidebar('Collections').click()
  await expect(person('Ben').locator('.n')).toHaveText('4')
  await person('Ben').locator('.cover').click()
  await win.getByRole('button', { name: 'Removed photos (1)' }).click()
  await tile('p0.jpg').click()
  await win.getByRole('button', { name: 'Put back' }).click()
  await win.getByTitle('Back').click()
  await expect(tiles()).toHaveCount(5)
})

test('searching a name shows that person first', async () => {
  await sidebar('Library').click()
  await win.getByTestId('search').fill('Ben')
  await expect(win.locator('.grid-header > span').first()).toHaveText('Ben (5)')
  await expect(tiles().first()).toHaveAttribute('title', /p[0-4]\.jpg/)
})

test('hide and show; merge two people', async () => {
  await sidebar('Collections').click()
  await person('Ben').getByTitle('Hide').click()
  await expect(people()).toHaveCount(1)
  await win.getByRole('button', { name: 'Show hidden (1)' }).click()
  await person('Ben').getByTitle('Show again').click()
  await expect(people()).toHaveCount(2)
  await person('Anna').getByTitle('Merge with…').click()
  const dlg = win.locator('dialog[open]')
  await dlg.getByRole('checkbox', { name: 'Ben' }).check()
  await dlg.getByRole('button', { name: 'Merge' }).click()
  await expect(people()).toHaveCount(1)
  await expect(person('Anna').locator('.n')).toHaveText('9')
})

test('turning off keeps names, or erases everything about faces', async () => {
  const toggle = () => win.getByTestId('set-find-people')
  await sidebar('Settings').click()
  await expect(toggle()).toBeChecked()
  await toggle().click()
  const dlg = win.locator('dialog[open]')
  await expect(dlg).toContainText('Keep names and corrections?')
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(toggle()).toBeChecked()
  await toggle().click()
  await dlg.getByRole('button', { name: 'Yes, keep them' }).click()
  await expect(toggle()).not.toBeChecked()
  await sidebar('Collections').click()
  await expect(people()).toHaveCount(0)
  await sidebar('Settings').click()
  await toggle().click()
  await expect(toggle()).toBeChecked()
  await idle()
  await sidebar('Collections').click()
  await expect(person('Anna')).toHaveCount(1)
  await sidebar('Settings').click()
  await toggle().click()
  await dlg.getByRole('button', { name: 'No, erase' }).click()
  await expect(toggle()).not.toBeChecked()
  expect(rows()).toEqual([0, 0, 0, 0, 0])
  expect((await readdir(lib)).length).toBe(9)
  await sidebar('Collections').click()
  await expect(win.getByRole('button', { name: 'Find people' })).toBeVisible()
})
