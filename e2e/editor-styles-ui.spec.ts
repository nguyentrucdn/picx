import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'fs/promises'
import { createServer, type Server } from 'http'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let server: Server
let dir: string
let id: number

/** Tiny ONNX models: `invert` (1 − x) and `own` (the photo, plus nothing from the style picture). */
function makeModels(out: string): void {
  const py = `
import sys, onnx
from onnx import TensorProto, helper
out = sys.argv[1]
def save(name, nodes, inputs, inits=()):
    g = helper.make_graph(nodes, name, inputs, [helper.make_tensor_value_info("y", TensorProto.FLOAT, None)], initializer=list(inits))
    m = helper.make_model(g, opset_imports=[helper.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, f"{out}/{name}.onnx")
x = helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 3, "H", "W"])
one = helper.make_tensor("one", TensorProto.FLOAT, [], [1.0])
zero = helper.make_tensor("zero", TensorProto.FLOAT, [], [0.0])
save("invert", [helper.make_node("Sub", ["one", "x"], ["y"])], [x], [one])
s = helper.make_tensor_value_info("s", TensorProto.FLOAT, [1, 3, "S", "S"])
save("own", [helper.make_node("ReduceMean", ["s"], ["m"], keepdims=1), helper.make_node("Mul", ["m", "zero"], ["m0"]), helper.make_node("Add", ["x", "m0"], ["y"])], [x, s], [zero])
`
  execFileSync('uv', ['run', '--project', 'engine', 'python', '-c', py, out])
}

const recipe = { layout: 'nchw', range: '0..1', channels: 'rgb', multiple: 4, fixed: null, maxSide: 512 }
async function entry(file: string, id: string, name: string, extra: Record<string, unknown> = {}) {
  const body = await readFile(file)
  return {
    id, group: 'Test styles', name, use: 'style', url: `https://models.test/${id}.onnx`, bytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'), licence: 'MIT', licenceUrl: 'https://example.com/l',
    sourceUrl: 'https://example.com/s', sample: `${id}.jpg`, recipe: { ...recipe, ...extra }
  }
}

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'picx-sui-models-'))
  makeModels(dir)
  server = createServer(async (req, res) => {
    const name = req.url?.slice(1)
    if (name === 'invert.onnx' || name === 'own.onnx') return void res.end(await readFile(join(dir, name)))
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const bundled = join(dir, 'bundled')
  await mkdir(join(bundled, 'samples'), { recursive: true })
  const models = [await entry(join(dir, 'invert.onnx'), 'invert', 'Invert'), await entry(join(dir, 'own.onnx'), 'own', 'Own', { styleImage: { size: 64 } })]
  await writeFile(join(bundled, 'catalog.json'), JSON.stringify({ version: 1, models }))
  const lib = await mkdtemp(join(tmpdir(), 'picx-sui-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-sui-ud-'))
  await sharp({ create: { width: 240, height: 160, channels: 3, background: { r: 40, g: 60, b: 80 } } }).jpeg().toFile(join(lib, 'dark.jpg'))
  await sharp({ create: { width: 80, height: 80, channels: 3, background: '#e0a030' } }).png().toFile(join(dir, 'painting.png'))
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
  await skipWithoutWebGL(win)
  await win.setViewportSize({ width: 1400, height: 860 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  id = await win.evaluate(() => window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10).then((r) => r[0].id))
})

test.afterAll(async () => {
  await app?.close()
  server?.close()
})

/** Mean brightness (0–255) of the editor's preview. */
const previewMean = (): Promise<number> =>
  win.getByTestId('editor-canvas').evaluate((c: HTMLCanvasElement) => {
    const t = document.createElement('canvas')
    t.width = c.width
    t.height = c.height
    const g = t.getContext('2d')!
    g.drawImage(c, 0, 0)
    const d = g.getImageData(0, 0, t.width, t.height).data
    let sum = 0
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2]
    return sum / (d.length / 4) / 3
  })

async function openEditor(): Promise<void> {
  if (await win.getByTestId('editor').isVisible()) return
  if (!(await win.getByTestId('viewer').isVisible())) await win.getByTestId('tile').first().dblclick()
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
  await win.getByRole('tab', { name: 'Styles' }).click()
}
async function closeEditor(save: boolean): Promise<void> {
  if (save) await win.getByTestId('editor-done').click()
  else {
    await win.getByRole('button', { name: 'Cancel' }).click()
    if (await win.getByRole('button', { name: 'Discard' }).isVisible()) await win.getByRole('button', { name: 'Discard' }).click()
  }
  await expect(win.getByTestId('editor')).toBeHidden()
}
const tile = (name: string) => win.getByTestId('style-tile').filter({ hasText: name })

test('choosing Cartoon then None, with undo', async () => {
  await openEditor()
  const plain = await previewMean()
  await tile('Cartoon').click()
  await expect(tile('Cartoon')).toHaveClass(/on/)
  await expect.poll(previewMean).not.toBeCloseTo(plain, 0)
  await tile('None').click()
  await expect.poll(previewMean).toBeCloseTo(plain, 0)
  await win.keyboard.press('ControlOrMeta+z')
  await expect(tile('Cartoon')).toHaveClass(/on/)
  await closeEditor(false)
})

test('strength slider changes the preview and is saved', async () => {
  await openEditor()
  await tile('Sketch').click()
  const full = await previewMean()
  const strength = win.getByRole('slider', { name: 'Strength' })
  await strength.fill('30')
  await strength.dispatchEvent('pointerup')
  await expect.poll(previewMean).not.toBeCloseTo(full, 0)
  await closeEditor(true)
  const saved = await win.evaluate((i) => window.picx.getEdits(i), id)
  expect(saved?.params.style).toEqual({ id: 'fx-sketch', strength: 30 })
})

test('a style is kept after saving and reopening', async () => {
  await openEditor()
  await expect(tile('Sketch')).toHaveClass(/on/)
  await expect(win.getByRole('slider', { name: 'Strength' })).toHaveValue('30')
  await tile('None').click()
  await closeEditor(true)
})

test('a downloaded AI style appears and applies', async () => {
  await openEditor()
  await expect(tile('Invert')).toHaveCount(0)
  await closeEditor(false)
  await win.evaluate(() => window.picx.addModel('invert'))
  await openEditor()
  const plain = await previewMean()
  await tile('Invert').click()
  await expect.poll(previewMean, { timeout: 30_000 }).toBeGreaterThan(plain + 60) // a dark photo, inverted
  await closeEditor(true)
  // the saved preview and thumbnail show the style too
  const saved = await win.evaluate(async (i) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = `picx://preview/${i}?t=${Date.now()}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (let k = 0; k < d.length; k += 4) sum += d[k] + d[k + 1] + d[k + 2]
    return sum / (d.length / 4) / 3
  }, id)
  expect(saved).toBeGreaterThan(150)
})

test('missing model banner downloads it', async () => {
  await win.evaluate(() => window.picx.removeModel('invert'))
  await openEditor()
  await expect(win.getByText("Invert isn’t downloaded")).toBeVisible()
  await win.getByRole('button', { name: 'Download' }).click()
  await expect(win.getByText("Invert isn’t downloaded")).toBeHidden({ timeout: 30_000 })
  await expect.poll(previewMean, { timeout: 30_000 }).toBeGreaterThan(150)
  await closeEditor(false)
})

test('your own style asks for a picture and applies with a ref', async () => {
  await win.evaluate(() => window.picx.addModel('own'))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as never
  }, join(dir, 'painting.png'))
  await openEditor()
  await win.getByRole('button', { name: 'Your own style…' }).click()
  await expect(tile('Own')).toHaveClass(/on/)
  await closeEditor(true)
  const saved = await win.evaluate((i) => window.picx.getEdits(i), id)
  expect(saved?.params.style?.id).toBe('own')
  expect(saved?.params.style?.ref).toMatch(/^[0-9a-f]{16}$/)
})
