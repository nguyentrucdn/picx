import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'fs/promises'
import { createServer, type Server } from 'http'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'

// Search by where photos were taken (offline place names) and by the words in them (a fake text model).

let app: ElectronApplication
let win: Page
let server: Server
let dir: string

/** `det`: text is where the picture is bright. `rec`: reads "open" whatever it is shown. */
function makeModels(out: string): void {
  const py = `
import sys, onnx
from onnx import TensorProto, helper
out = sys.argv[1]
def save(name, nodes, inits):
    x = helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 3, "H", "W"])
    y = helper.make_tensor_value_info("y", TensorProto.FLOAT, None)
    m = helper.make_model(helper.make_graph(nodes, name, [x], [y], initializer=inits), opset_imports=[helper.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, f"{out}/{name}.onnx")
c = lambda n, v: helper.make_tensor(n, TensorProto.FLOAT, [], [v])
save("det", [helper.make_node("ReduceMean", ["x"], ["m"], axes=[1], keepdims=1), helper.make_node("Mul", ["m", "k"], ["s"]), helper.make_node("Sigmoid", ["s"], ["y"])], [c("k", 4.0)])
rows = [[0, 1, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0], [0, 0, 0, 1, 0, 0], [0, 0, 0, 0, 1, 0]]
cols = helper.make_tensor("cols", TensorProto.FLOAT, [1, 4, 6], [float(v) for r in rows for v in r])
save("rec", [helper.make_node("ReduceSum", ["x"], ["s"], keepdims=0), helper.make_node("Mul", ["s", "zero"], ["z"]), helper.make_node("Add", ["cols", "z"], ["y"])], [c("zero", 0.0), cols])
`
  execFileSync('uv', ['run', '--project', 'engine', 'python', '-c', py, out])
}

const sha = async (f: string): Promise<{ bytes: number; sha256: string }> => {
  const b = await readFile(f)
  return { bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }
}

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'picx-find-models-'))
  makeModels(dir)
  server = createServer(async (req, res) => {
    const name = req.url?.slice(1)
    if (name === 'det.onnx' || name === 'rec.onnx')
      return void res.end(await readFile(join(dir, name)))
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const bundled = join(dir, 'bundled')
  await mkdir(join(bundled, 'samples'), { recursive: true })
  const reader = {
    id: 'fake-reader',
    group: 'Finding photos',
    name: 'Read text',
    use: 'text',
    url: 'https://models.test/det.onnx',
    ...(await sha(join(dir, 'det.onnx'))),
    extra: { url: 'https://models.test/rec.onnx', ...(await sha(join(dir, 'rec.onnx'))) },
    licence: 'Apache-2.0',
    licenceUrl: 'https://example.com/l',
    sourceUrl: 'https://example.com/s',
    sample: 'reader.jpg',
    recipe: {
      layout: 'nchw',
      range: '0..1',
      channels: 'bgr',
      norm: 'imagenet',
      multiple: 32,
      fixed: null,
      maxSide: 320,
      charset: 'open'
    }
  }
  await writeFile(join(bundled, 'catalog.json'), JSON.stringify({ version: 1, models: [reader] }))
  const lib = await mkdtemp(join(tmpdir(), 'picx-find-lib-'))
  // taken in Hoi An (Vietnam), with nothing written on it
  await sharp({ create: { width: 64, height: 48, channels: 3, background: '#203040' } })
    .jpeg()
    .withExif({
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '15/1 52/1 4600/100',
        GPSLongitudeRef: 'E',
        GPSLongitude: '108/1 19/1 5200/100'
      }
    })
    .toFile(join(lib, 'trip.jpg'))
  // a "sign": one light line on dark, which the fake detector finds and the fake reader reads as "open"
  const line = await sharp({
    create: { width: 140, height: 30, channels: 3, background: '#ffffff' }
  })
    .png()
    .toBuffer()
  await sharp({ create: { width: 200, height: 120, channels: 3, background: '#000000' } })
    .composite([{ input: line, left: 30, top: 45 }])
    .png()
    .toFile(join(lib, 'shop.png'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-find-ud-'))
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: {
      ...process.env,
      PICX_USER_DATA: ud,
      PICX_AUTO_ANALYSIS: '0',
      PICX_TEST_MODELS_BUNDLED: bundled,
      PICX_TEST_MODELS_HOST: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      PICX_TEST_MODELS_CATALOG: 'none'
    }
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 850 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
})

test.afterAll(async () => {
  await app?.close()
  server?.close()
})

const headings = (): ReturnType<Page['locator']> => win.locator('.grid-header > span')
const search = (text: string): Promise<void> => win.getByPlaceholder(/Search photos/).fill(text)

test('a place name finds the photos taken there, accents or not', async () => {
  await search('Hoi An')
  await expect(headings()).toHaveText(['Taken in “Hoi An” (1)'], { timeout: 30_000 })
  await search('Việt') // accents don't matter
  await expect(headings()).toHaveText(['Taken in “Việt” (1)'], { timeout: 30_000 })
  await search('ietnam') // the start of a word, not its middle
  await expect(win.locator('.empty')).toContainText('No matches.', { timeout: 30_000 })
})

test('the Info panel names the place; clicking it shows the photos taken there', async () => {
  await search('')
  const id = await win.evaluate(() =>
    window.picx
      .queryMedia({ sort: 'taken_desc' }, 0, 10)
      .then((r) => r.find((m) => m.name === 'trip.jpg')!.id)
  )
  await win.locator(`[data-testid="tile"][data-id="${id}"]`).dblclick()
  await win.keyboard.press('i')
  // (GeoNames puts Hoi An in Da Nang since Vietnam's 2025 merger of provinces)
  await expect(win.getByTestId('info-place')).toHaveText(/^Hoi An, .+, Vietnam$/, {
    timeout: 30_000
  })
  await win.getByTestId('info-place').click()
  await expect(win.getByTestId('viewer')).toBeHidden()
  await expect(win.getByPlaceholder(/Search photos/)).toHaveValue('Hoi An')
  await expect(headings()).toHaveText(['Taken in “Hoi An” (1)'], { timeout: 30_000 })
})

test('words in photos: found once the text model is downloaded and has read them', async () => {
  await search('open')
  await expect(win.locator('.empty')).toContainText('No matches.', { timeout: 30_000 })
  const hint = win.getByTestId('text-model-hint')
  await expect(hint).toContainText('Download Read text')
  await hint.getByRole('button').click()
  await expect(headings()).toHaveText(['Text in photo (1)'], { timeout: 60_000 })
  await expect(win.locator('[data-testid="tile"]')).toHaveCount(1)
})

test('Settings lists the text model under Finding photos', async () => {
  await win.getByRole('button', { name: /Settings/ }).click()
  const section = win
    .getByTestId('model-section')
    .filter({ has: win.getByRole('heading', { name: 'Finding photos', exact: true }) })
  await expect(section.getByTestId('model-row')).toHaveCount(1)
  await expect(section).toContainText('Read text')
})
