import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createHash, randomBytes } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, mkdtemp, writeFile } from 'fs/promises'
import { createServer, type Server } from 'http'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import { DEFAULT_EDITS } from '../src/shared/edits'
import type {} from '../src/preload/index.d'

let app: ElectronApplication
let win: Page
let ud: string
let server: Server
let slow = false
const BODY = randomBytes(400_000)
const SHA = createHash('sha256').update(BODY).digest('hex')

const recipe = { layout: 'nchw', range: '0..255', channels: 'rgb', multiple: 4, fixed: null, maxSide: 512 }
const entry = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, group: 'Paintings', name, use: 'style', url: `https://models.test/${id}.onnx`, bytes: BODY.length, sha256: SHA,
  licence: 'BSD-3', licenceUrl: 'https://example.com/licence', sourceUrl: 'https://example.com/source', sample: `${id}.jpg`,
  note: 'Works on anything', recipe, ...extra
})

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.endsWith('.onnx')) {
      if (!slow) return void res.end(BODY)
      res.write(BODY.subarray(0, 50_000))
      const t = setInterval(() => res.write(BODY.subarray(0, 100)), 100)
      res.on('close', () => clearInterval(t))
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const host = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const bundled = await mkdtemp(join(tmpdir(), 'picx-models-bundled-'))
  await mkdir(join(bundled, 'samples'))
  await writeFile(
    join(bundled, 'catalog.json'),
    JSON.stringify({
      version: 1,
      models: [
        entry('paint-good', 'Mosaic'),
        entry('paint-bad', 'Candy', { sha256: 'c'.repeat(64) }),
        entry('paint-new', 'From the future', { recipe: { ...recipe, layout: 'nwhc' } })
      ]
    })
  )
  await sharp({ create: { width: 32, height: 32, channels: 3, background: '#c84' } }).jpeg().toFile(join(bundled, 'samples', 'paint-good.jpg'))
  ud = await mkdtemp(join(tmpdir(), 'picx-models-ud-'))
  const lib = await mkdtemp(join(tmpdir(), 'picx-models-lib-'))
  await sharp({ create: { width: 64, height: 48, channels: 3, background: '#468' } }).jpeg().toFile(join(lib, 'a.jpg'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: {
      ...process.env,
      PICX_USER_DATA: ud,
      PICX_AUTO_ANALYSIS: '0',
      PICX_TEST_MODELS_BUNDLED: bundled,
      PICX_TEST_MODELS_HOST: host,
      // an unreachable catalog: the bundled one is listed
      PICX_TEST_MODELS_CATALOG: 'http://127.0.0.1:9/models/catalog.json'
    }
  })
  win = await app.firstWindow()
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('tile')).toHaveCount(1, { timeout: 30_000 })
  await win.getByRole('button', { name: /Settings/ }).click()
  await expect(win.getByRole('heading', { name: 'AI models' })).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  server?.close()
})

const row = (name: string) => win.getByTestId('model-row').filter({ hasText: name })

test('offline catalog still lists the bundled models, with licence, source and sample', async () => {
  await expect(win.getByTestId('model-row')).toHaveCount(3)
  await expect(win.getByText('These run on this computer. Your photos never leave it.')).toBeVisible()
  const good = row('Mosaic')
  await expect(good).toContainText('Works on anything')
  await expect(good).toContainText('0.4 MB')
  await expect(good.getByRole('link', { name: 'BSD-3' })).toBeVisible()
  await expect(good.getByRole('link', { name: 'Source' })).toBeVisible()
  await expect(good.locator('img')).toHaveJSProperty('naturalWidth', 32)
  await expect(row('From the future')).toContainText('Needs a newer picx')
  await expect(row('From the future').getByRole('checkbox')).toHaveCount(0)
})

test('tick downloads with progress and shows Downloaded size', async () => {
  await row('Mosaic').getByRole('checkbox').click()
  await expect(row('Mosaic').getByRole('checkbox')).toBeChecked()
  await expect(row('Mosaic')).toContainText('Downloaded')
  await expect(win.getByTestId('models-total')).toHaveText('Downloaded: 0.4 MB')
  expect(existsSync(join(ud, 'models', 'paint-good.onnx'))).toBe(true)
})

test('a bad checksum shows the reason and Try again', async () => {
  await row('Candy').getByRole('checkbox').click()
  await expect(row('Candy')).toContainText(/didn.t pass the check/)
  await expect(row('Candy').getByRole('checkbox')).not.toBeChecked()
  await expect(row('Candy').getByRole('button', { name: 'Try again' })).toBeVisible()
  expect(existsSync(join(ud, 'models', 'paint-bad.onnx'))).toBe(false)
})

test('untick a style in use asks first, Keep keeps it', async () => {
  const id = await win.evaluate(() => window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10).then((r) => r[0].id))
  const preview = [...(await sharp({ create: { width: 8, height: 6, channels: 3, background: '#c84' } }).jpeg().toBuffer())]
  await win.evaluate(
    ([i, p, b]) => window.picx.saveEdits(i as number, p as never, new Uint8Array(b as number[])),
    [id, { ...DEFAULT_EDITS, style: { id: 'paint-good', strength: 100 } }, preview] as const
  )
  expect(await win.evaluate(() => window.picx.modelUsage('paint-good'))).toBe(1)
  await row('Mosaic').getByRole('checkbox').click()
  await expect(win.getByText("1 photo uses Mosaic. It'll show without it until you download it again.")).toBeVisible()
  await win.getByRole('button', { name: 'Keep' }).click()
  await expect(row('Mosaic').getByRole('checkbox')).toBeChecked()
  expect(existsSync(join(ud, 'models', 'paint-good.onnx'))).toBe(true)
  await row('Mosaic').getByRole('checkbox').click()
  await win.getByRole('button', { name: 'Delete' }).click()
  await expect(row('Mosaic').getByRole('checkbox')).not.toBeChecked()
  expect(existsSync(join(ud, 'models', 'paint-good.onnx'))).toBe(false)
})

test('untick during a download cancels it and leaves nothing', async () => {
  slow = true
  await row('Mosaic').getByRole('checkbox').click()
  await expect(row('Mosaic').getByRole('progressbar')).toBeVisible()
  await row('Mosaic').getByRole('checkbox').click()
  await expect(row('Mosaic').getByRole('checkbox')).not.toBeChecked()
  await expect(row('Mosaic').getByRole('progressbar')).toHaveCount(0)
  slow = false
  expect(existsSync(join(ud, 'models', 'paint-good.onnx'))).toBe(false)
  expect(existsSync(join(ud, 'models', 'paint-good.onnx.part'))).toBe(false)
})
