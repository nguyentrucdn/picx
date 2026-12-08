import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readFile, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { normalizeEdits } from '../src/shared/edits'
import { skipWithoutWebGL } from './webgl'

// Send to phone, with this test fetching what the page on the phone would.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0' // picx makes its own certificate
let app: ElectronApplication
let win: Page
let dir: string

const photo = (name: string, r: number): Promise<unknown> =>
  sharp({ create: { width: 300, height: 200, channels: 3, background: { r, g: 90, b: 140 } } }).jpeg().toFile(join(dir, name))
const url = (): Promise<string | null> => win.evaluate(async () => (await window.picx.phoneSync()).url)
const list = async (): Promise<string[]> => {
  const base = await url()
  const { items } = (await (await fetch(`${base}/list`)).json()) as { items: { id: number }[] }
  return items.map((i) => `${base}/item/${i.id}`)
}

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'picx-sync-'))
  await photo('old.jpg', 10)
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: { ...process.env, PICX_USER_DATA: await mkdtemp(join(tmpdir(), 'picx-sync-ud-')), PICX_AUTO_ANALYSIS: '0', PICX_PHONE_HELPER: resolve('scripts/fake-phone.mjs'), PICX_FAKE_PHONE_DIR: await mkdtemp(join(tmpdir(), 'picx-sync-ph-')) }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1280, height: 860 })
  await win.evaluate((d) => window.picx.addFolderPath(d), dir)
  await expect.poll(() => win.evaluate(() => window.picx.countMedia({ sort: 'taken_desc' }))).toBe(1)
})

test.afterAll(async () => {
  await app?.close()
})

test('set up, choose a folder, and new photos wait for the phone', async () => {
  await win.getByTestId('sync-nav').click()
  await win.getByRole('button', { name: 'Set up' }).click()
  await expect(win.getByTestId('sync-qr')).toBeVisible()
  await win.locator('.sync-folder input').click()
  await expect(win.getByRole('button', { name: 'Also send the 1 item already there…' })).toBeVisible()
  expect(await list()).toEqual([])
  await photo('new.jpg', 200)
  await expect.poll(list, { timeout: 20_000 }).toHaveLength(1)
  await expect(win.getByTestId('sync-nav')).toContainText('1 item waiting')
  const [item] = await list()
  expect(Buffer.from(await (await fetch(item)).arrayBuffer()).equals(await readFile(join(dir, 'new.jpg')))).toBe(true)
  await fetch(`${await url()}/done`, { method: 'POST', body: JSON.stringify([Number(item.split('/').pop())]) })
  await expect(win.getByTestId('sync-nav')).toContainText('Up to date')
  await expect(win.getByTestId('sync-status')).toContainText('1 item sent so far.')
})

test('the page saves what is ticked, and tells picx', async () => {
  await photo('third.jpg', 60)
  await photo('fourth.jpg', 170)
  await expect.poll(list, { timeout: 20_000 }).toHaveLength(2)
  const preload = join(await mkdtemp(join(tmpdir(), 'picx-sync-pre-')), 'p.js')
  await writeFile(preload, 'window.shared=[];navigator.canShare=()=>true;navigator.share=async d=>{if(window.cancel){const e=new Error();e.name="AbortError";throw e}window.shared.push(d.files.map(f=>[f.name,f.type,f.size]))}')
  const opened = app.waitForEvent('window')
  await app.evaluate(async ({ BrowserWindow, session }, o) => {
    const ses = session.fromPartition('phone-test')
    ses.setCertificateVerifyProc((_r, cb) => cb(0))
    const w = new BrowserWindow({ width: 390, height: 800, webPreferences: { session: ses, preload: o.preload, contextIsolation: false, sandbox: false } })
    void w.loadURL(o.url)
  }, { preload, url: (await url())! })
  const phone = await opened
  const errors: string[] = []
  phone.on('console', (m) => m.type() === 'error' && !/404/.test(m.text()) && errors.push(m.text()))
  const save = phone.locator('#save')
  const shared = (): Promise<[string, string, number][][]> => phone.evaluate(() => (window as unknown as { shared: [string, string, number][][] }).shared)
  await expect(save).toHaveText('Save 2 items')
  await expect(save).toBeEnabled()
  await expect.poll(() => phone.locator('#grid img').evaluateAll((l) => l.filter((x) => (x as HTMLImageElement).naturalWidth > 0).length)).toBe(2)
  if (process.env.PICX_SHOT) await phone.screenshot({ path: process.env.PICX_SHOT })

  await phone.evaluate('window.cancel = true')
  await save.click()
  await expect(phone.locator('#status')).toHaveText('Not saved.')
  expect(await list()).toHaveLength(2)
  await phone.evaluate('window.cancel = false')

  await phone.getByLabel('fourth.jpg').uncheck()
  await expect(save).toHaveText('Save 1 item')
  await expect(save).toBeEnabled()
  await save.click()
  await expect.poll(list).toHaveLength(1)
  expect((await shared())[0]).toEqual([['third.jpg', 'image/jpeg', (await readFile(join(dir, 'third.jpg'))).length]])
  await expect(phone.locator('label.saved')).toHaveCount(1)

  await phone.getByLabel('fourth.jpg').check()
  await expect(save).toBeEnabled()
  await save.click()
  await expect.poll(list).toHaveLength(0)
  await expect(phone.locator('#status')).toContainText('Saved 1 item.')
  await phone.getByLabel('third.jpg').check() // saved by mistake somewhere else: once more
  await expect(save).toBeEnabled()
  expect(errors).toEqual([])
  await phone.close()
})

test('an edited photo is sent as edited', async () => {
  await skipWithoutWebGL(win)
  await photo('edit me.jpg', 120)
  const find = (): Promise<number | undefined> => win.evaluate(async () => (await window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10)).find((m) => m.name === 'edit me.jpg')?.id)
  await expect.poll(find, { timeout: 20_000 }).toBeTruthy()
  const jpeg = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#fff' } }).jpeg().toBuffer()
  await win.evaluate(async ({ id, params, bytes }) => window.picx.saveEdits(id, params, new Uint8Array(bytes)), { id: (await find())!, params: normalizeEdits({ exposure: 3 }), bytes: [...jpeg] })
  await expect.poll(list, { timeout: 30_000 }).toHaveLength(1)
  const sent = Buffer.from(await (await fetch((await list())[0])).arrayBuffer())
  const red = async (b: Buffer): Promise<number> => (await sharp(b).stats()).channels[0].mean
  expect(await red(sent)).toBeGreaterThan((await red(await readFile(join(dir, 'edit me.jpg')))) + 50)
})

test('a new code replaces the old; off means off', async () => {
  const before = (await url())!
  expect(await (await fetch(before)).text()).toContain('Save to Photos')
  await win.getByRole('button', { name: 'New code' }).click()
  await expect.poll(async () => (await fetch(`${before}/list`)).status).toBe(404)
  const now = (await url())!
  if (process.env.PICX_SHOT) await win.screenshot({ path: `${process.env.PICX_SHOT}.app.png` })
  await win.getByRole('button', { name: 'Turn off' }).click()
  await expect(win.getByRole('button', { name: 'Set up' })).toBeVisible()
  await expect(fetch(`${now}/list`)).rejects.toThrow()
})
