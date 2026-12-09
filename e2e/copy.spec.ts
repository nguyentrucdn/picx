import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { existsSync, readFileSync, rmSync } from 'fs'
import { copyFile, mkdtemp, realpath, utimes } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, dirname, join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let lib: string
let clip: string // stands in for the clipboard

const tile = (n: string): ReturnType<Page['locator']> =>
  win.locator(`[data-testid="tile"][title="${n}"]`)
const copied = (): string[] | null => {
  try {
    return (JSON.parse(readFileSync(clip, 'utf8')) as { files: string[] }).files
  } catch {
    return null
  }
}

test.beforeAll(async () => {
  lib = await realpath(await mkdtemp(join(tmpdir(), 'picx-copy-lib-')))
  const ud = await mkdtemp(join(tmpdir(), 'picx-copy-ud-'))
  clip = join(await mkdtemp(join(tmpdir(), 'picx-copy-clip-')), 'clipboard.json')
  for (const [i, n] of ['a.jpg', 'b.jpg'].entries()) {
    await sharp({
      create: { width: 300, height: 200, channels: 3, background: i ? '#363' : '#468' }
    })
      .jpeg()
      .withExif({ IFD0: { Make: 'TestCam' } })
      .toFile(join(lib, n))
    const d = new Date(2026, 5, 1, 9, i)
    await utimes(join(lib, n), d, d)
  }
  await copyFile(resolve('e2e/fixtures/clip.webm'), join(lib, 'v.webm'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0', PICX_TEST_CLIPBOARD: clip }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.locator('[data-testid="tile"] img')).toHaveCount(3, { timeout: 30_000 })
})
test.afterAll(async () => {
  await app?.close()
})

test('⌘C copies the selected photos and videos as files', async () => {
  await tile('a.jpg').click()
  await tile('v.webm').click({ modifiers: ['ControlOrMeta'] })
  await win.keyboard.press('ControlOrMeta+c')
  await expect.poll(copied).toEqual([join(lib, 'a.jpg'), join(lib, 'v.webm')])
  await expect(win.getByRole('status')).toHaveText('Copied 2 files')
})

type TestMenu = { pick: string | null; shown?: string[] }
/** Right-click a tile; picx's menu answers `pick` instead of showing (the system's menus can't be clicked from a test). */
const rightClick = async (n: string, pick: string | null): Promise<string[]> => {
  await app.evaluate((_e, p) => {
    ;(globalThis as { picxTestMenu?: TestMenu }).picxTestMenu = { pick: p }
  }, pick)
  rmSync(clip, { force: true })
  await tile(n).click({ button: 'right' })
  await expect
    .poll(() =>
      app.evaluate(() => !!(globalThis as { picxTestMenu?: TestMenu }).picxTestMenu?.shown)
    )
    .toBe(true)
  const shown = await app.evaluate(
    () => (globalThis as { picxTestMenu?: TestMenu }).picxTestMenu!.shown!
  )
  return shown
}

test('right-click: a tile outside the selection is chosen alone; Copy copies the selection', async () => {
  await tile('a.jpg').click()
  await tile('v.webm').click({ modifiers: ['ControlOrMeta'] })
  // within the selection: the menu is for both
  expect(await rightClick('v.webm', 'Copy')).toEqual(
    expect.arrayContaining(['Copy', 'Move to trash'])
  )
  await expect.poll(copied).toEqual([join(lib, 'a.jpg'), join(lib, 'v.webm')])
  await expect(win.getByRole('status')).toHaveText('Copied 2 files')
  // outside it: that one alone, with what can be done to one
  const one = await rightClick('b.jpg', 'Copy')
  expect(one).toEqual(expect.arrayContaining(['Copy', 'Edit', 'Move to trash']))
  expect(one.some((l) => l.startsWith('Show in'))).toBe(true)
  await expect(win.locator('[data-testid="tile"].selected')).toHaveCount(1)
  await expect.poll(copied).toEqual([join(lib, 'b.jpg')])
  // nothing chosen: nothing happens
  await rightClick('a.jpg', null)
  await expect(win.locator('.trash-dialog, [role="dialog"]')).toHaveCount(0)
})

test('right-click: albums, similar groups and edits, as in the bar', async () => {
  const trip = await win.evaluate(() => window.picx.createAlbum('Trip'))
  const one = await rightClick('a.jpg', 'Add to album › Trip')
  expect(one).toEqual(
    expect.arrayContaining([
      'Add to album › Trip',
      'Add to album › New album…',
      'Auto-fix',
      'Copy edits',
      'Paste edits',
      'Remove edits',
      'Analyse selection'
    ])
  )
  expect(one).not.toContain('Group together')
  await expect
    .poll(() =>
      win.evaluate(
        (id) => window.picx.listAlbums().then((l) => l.find((a) => a.id === id)!.count),
        trip.id
      )
    )
    .toBe(1)

  await tile('b.jpg').click({ modifiers: ['ControlOrMeta'] })
  const two = await rightClick('b.jpg', 'Add to album › New album…')
  expect(two).toEqual(expect.arrayContaining(['Group together', 'Add to album › Trip']))
  expect(two).not.toContain('Edit')
  // a name is needed: the bar's own album box opens for it
  await expect(win.getByTestId('album-menu').getByPlaceholder('Album name')).toBeFocused()
  await win.keyboard.type('Beach')
  await win.keyboard.press('Enter')
  await expect
    .poll(() =>
      win.evaluate(() =>
        window.picx.listAlbums().then((l) => l.find((a) => a.name === 'Beach')?.count ?? 0)
      )
    )
    .toBe(2)
})

test('an edited photo is copied with its edits, keeping its name and details; the original is untouched', async () => {
  await skipWithoutWebGL(win)
  await tile('b.jpg').click()
  await win.getByTestId('edit-selection').click()
  await expect(win.getByTestId('editor-done')).toBeEnabled()
  await win.getByTestId('slider-exposure').locator('input').fill('2')
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()

  await tile('b.jpg').click()
  await win.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => copied()?.[0] ?? '').toMatch(/b\.jpg$/)
  const file = copied()![0]
  expect(dirname(file)).not.toBe(lib)
  expect(basename(file)).toBe('b.jpg')
  expect(existsSync(file)).toBe(true)
  const brightness = async (p: string): Promise<number> => (await sharp(p).stats()).channels[1].mean
  expect(await brightness(file)).toBeGreaterThan((await brightness(join(lib, 'b.jpg'))) + 30)
  expect((await sharp(file).metadata()).exif?.toString('latin1')).toContain('TestCam')
  await expect(win.getByRole('status')).toHaveText('Copied')
})
