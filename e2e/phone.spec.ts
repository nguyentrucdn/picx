import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, readdirSync } from 'fs'
import { mkdir, mkdtemp, rename, rm, utimes, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

// The whole phone flow against the fake phone helper (scripts/fake-phone.mjs): a folder of files acting as an iPhone.
let app: ElectronApplication
let win: Page
let phone: string
let pictures: string
const NAME = 'Test iPhone'
const archive = () => join(pictures, NAME)
const onPhone = () => readdirSync(phone, { recursive: true }).map(String).filter((f) => /\.(JPG|AAE)$/.test(f)).sort()

async function put(folder: string, name: string, when: Date, r: number): Promise<void> {
  await mkdir(join(phone, folder), { recursive: true })
  const p = join(phone, folder, name)
  if (name.endsWith('.AAE')) await writeFile(p, `<plist>${name}</plist>`)
  else await sharp({ create: { width: 300, height: 200, channels: 3, background: { r, g: 90, b: 140 } } }).jpeg().toFile(p)
  await utimes(p, when, when)
}

const idOf = (path: string) =>
  win.evaluate(async (p) => (await window.picx.queryMedia({ sort: 'taken_desc' }, 0, 100)).find((m) => m.name === p.split('/').pop())?.id, path)

// No phone support on Windows yet (no helper is started there), and these use POSIX paths.
test.skip(process.platform === 'win32', 'no phone support on Windows yet')

test.beforeAll(async () => {
  phone = await mkdtemp(join(tmpdir(), 'picx-phone-'))
  pictures = await mkdtemp(join(tmpdir(), 'picx-pictures-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-ph-ud-'))
  const trash = await mkdtemp(join(tmpdir(), 'picx-ph-trash-'))
  const nov = new Date(2026, 10, 7, 8, 47)
  const dec = new Date(2026, 11, 6, 18, 37)
  await put('202611_a', 'IMG_8756.JPG', nov, 10)
  await put('202611_a', 'IMG_8802.JPG', new Date(2026, 10, 26, 19, 14), 60)
  await put('202612_a', 'IMG_8813.JPG', dec, 120)
  await put('202612_a', 'IMG_E8813.JPG', dec, 200)
  await put('202612_a', 'IMG_8813.AAE', dec, 0)
  await writeFile(join(phone, 'locked'), '')
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: {
      ...process.env,
      PICX_USER_DATA: ud,
      PICX_AUTO_ANALYSIS: '0',
      PICX_TEST_TRASH_DIR: trash,
      PICX_PHONE_HELPER: resolve('scripts/fake-phone.mjs'),
      PICX_FAKE_PHONE_DIR: phone
    }
  })
  await app.evaluate(({ app }, dir) => app.setPath('pictures', dir), pictures)
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 860 })
})

test.afterAll(async () => {
  await app?.close()
})

test('plug in: the phone shows up, waits for unlock, asks for a folder once, then copies everything', async () => {
  await expect(win.getByTestId('phone-nav')).toHaveCount(0)
  await writeFile(join(phone, 'device.json'), JSON.stringify({ key: 'SERIAL-TEST', name: NAME }))
  await expect(win.getByTestId('phone-nav')).toContainText(NAME)
  await win.getByTestId('phone-nav').click()
  await expect(win.getByTestId('phone-screen')).toContainText('Unlock your iPhone to continue')

  await rm(join(phone, 'locked'))
  await expect(win.getByTestId('phone-screen')).toContainText(`Where should picx keep the photos from ${NAME}?`)
  await expect(win.getByTestId('phone-screen')).toContainText(archive())
  await win.getByRole('button', { name: 'Use this folder' }).click()
  await expect(win.getByTestId('phone-ready')).toHaveText('Up to date.', { timeout: 20_000 })
  expect(readdirSync(archive(), { recursive: true }).map(String).filter((f) => f.includes('.')).sort()).toEqual([
    join('2026-11', 'IMG_8756.JPG'),
    join('2026-11', 'IMG_8802.JPG'),
    join('2026-12', 'IMG_8813.AAE'),
    join('2026-12', 'IMG_8813.JPG'),
    join('2026-12', 'IMG_E8813.JPG')
  ])

  // the archive is a normal library folder; the edited pair is one photo
  await win.getByRole('button', { name: 'Show photos' }).click()
  await expect(win.getByTestId('tile')).toHaveCount(3, { timeout: 20_000 })
  await expect(win.locator('[data-testid="tile"][title="IMG_E8813.JPG"]')).toHaveCount(1)
  await expect(win.locator('[data-testid="tile"][title="IMG_8813.JPG"]')).toHaveCount(0)
})

test('photos deleted in picx are offered once; unticked ones stay on the phone', async () => {
  const ids = [await idOf('IMG_8756.JPG'), await idOf('IMG_E8813.JPG')]
  await win.evaluate((ids) => window.picx.trash(ids as number[]), ids)
  await win.getByTestId('phone-nav').click()
  await expect(win.getByTestId('phone-removals')).toContainText('2 photos you removed in picx are still on the phone')
  await expect(win.getByTestId('phone-nav').locator('.count')).toHaveText('2')

  await win.getByRole('button', { name: 'Remove from phone' }).click()
  const list = win.getByTestId('phone-remove-list')
  await expect(list.locator('li')).toHaveCount(2)
  await expect(list).toContainText('IMG_E8813.JPG')
  await expect(list).toContainText('3 files')
  await expect(win.locator('dialog.confirm')).toContainText('permanently')
  await list.locator('li', { hasText: 'IMG_8756.JPG' }).getByRole('checkbox').uncheck()
  await expect(win.locator('dialog.confirm h3')).toHaveText(`Remove 1 photo from ${NAME}?`)
  await win.getByTestId('confirm-ok').click()

  await expect(win.getByTestId('phone-result')).toContainText('Removed 1 photo from the phone.')
  expect(onPhone()).toEqual([join('202611_a', 'IMG_8756.JPG'), join('202611_a', 'IMG_8802.JPG')])
  await expect(win.getByTestId('phone-removals')).toContainText('1 photo you removed in picx is still on the phone')
})

test('a file deleted outside picx is offered as "Copy again", and comes back', async () => {
  await rm(join(archive(), '2026-11', 'IMG_8802.JPG'))
  await expect(win.getByTestId('phone-stranded')).toContainText('1 photo on the phone is no longer in the archive', { timeout: 20_000 })
  await win.getByRole('button', { name: 'Copy again' }).click()
  await expect(win.getByTestId('phone-stranded')).toHaveCount(0, { timeout: 20_000 })
  expect(existsSync(join(archive(), '2026-11', 'IMG_8802.JPG'))).toBe(true)
})

test('an archive folder that went away is reported; a phone that is not trusted gets a hint', async () => {
  await rename(archive(), `${archive()}-moved`)
  await writeFile(join(phone, 'locked'), '')
  await rm(join(phone, 'locked'))
  await expect(win.getByTestId('phone-screen')).toContainText('Archive folder not available — reconnect the drive or choose a new folder', {
    timeout: 20_000
  })
  await rename(`${archive()}-moved`, archive())

  await writeFile(join(phone, 'untrusted'), '')
  await expect(win.getByTestId('phone-screen')).toContainText('Unlock your iPhone and tap Trust')
  await rm(join(phone, 'untrusted'))

  await rm(join(phone, 'device.json'))
  await expect(win.getByTestId('phone-nav')).toHaveCount(0)
  await expect(win.locator('.main')).toContainText('The phone was disconnected')
})
