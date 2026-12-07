import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let win: Page
let lib: string

test.beforeAll(async () => {
  lib = await mkdtemp(join(tmpdir(), 'picx-set-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-set-ud-'))
  await sharp({ create: { width: 64, height: 48, channels: 3, background: '#468' } }).jpeg().toFile(join(lib, 'a.jpg'))
  app = await electron.launch({ args: [resolve('out/main/index.js')], env: { ...process.env, PICX_USER_DATA: ud, PICX_AUTO_ANALYSIS: '0' } })
  win = await app.firstWindow()
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('tile')).toHaveCount(1, { timeout: 30_000 })
})

test.afterAll(async () => {
  await app?.close()
})

test('settings persist across a reload', async () => {
  await win.getByRole('button', { name: /Settings/ }).click()
  await expect(win.getByRole('heading', { name: 'Updates' })).toBeVisible()
  const updates = win.getByTestId('set-check-updates')
  const crash = win.getByTestId('set-crash-reports')
  await expect(updates).toBeChecked()
  await expect(crash).not.toBeChecked()
  await updates.uncheck()
  await crash.check()
  await win.reload()
  await win.getByRole('button', { name: /Settings/ }).click()
  await expect(win.getByTestId('set-check-updates')).not.toBeChecked()
  await expect(win.getByTestId('set-crash-reports')).toBeChecked()
  expect(await win.evaluate(() => window.picx.getSettings())).toMatchObject({ checkUpdates: false, crashReports: true })
})

test('cache cleanup and removing missing items', async () => {
  await expect(win.getByTestId('cache-usage')).toContainText(/use \d/)
  await win.getByRole('button', { name: 'Clean up cache' }).click()
  await expect(win.getByTestId('cleaned')).toHaveText('Nothing to clean up.')
  await expect(win.getByTestId('missing-count')).toHaveText('Every item in your library has its file.')
  await rm(join(lib, 'a.jpg'))
  await expect(win.getByTestId('missing-count')).toHaveText('1 item’s file is gone from disk.', { timeout: 20_000 })
  await win.getByRole('button', { name: 'Remove missing items' }).click()
  await win.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(win.getByTestId('missing-count')).toHaveText('Every item in your library has its file.')
  expect(await win.evaluate(() => window.picx.countMedia({ sort: 'taken_desc' }))).toBe(0)
})

test('Check now reports the result in Settings', async () => {
  await win.getByRole('button', { name: 'Check now' }).click()
  // dev builds never contact the update feed; the updater reports no update
  await expect(win.getByTestId('update-text')).toHaveText(/picx is up to date\.|Couldn’t check for updates\./)
})
