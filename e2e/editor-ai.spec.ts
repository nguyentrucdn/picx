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
import { DEFAULT_EDITS, type EditParams } from '../src/shared/edits'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

let app: ElectronApplication
let win: Page
let server: Server
let dir: string
let lib: string
let id: number

/** Tiny ONNX models: `parts` (class 1 where the picture is bright, 0 where dark). */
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
half = helper.make_tensor("half", TensorProto.FLOAT, [], [0.5])
nodes = [helper.make_node("ReduceMean", ["x"], ["b"], axes=[1], keepdims=1), helper.make_node("Sub", ["one", "b"], ["d"]), helper.make_node("Concat", ["d", "b"], ["y"], axis=1)]
save("parts", nodes, [x], [one])
save("scene", nodes, [x], [one])
img = helper.make_tensor_value_info("image", TensorProto.FLOAT, [1, 3, 64, 64])
mask = helper.make_tensor_value_info("mask", TensorProto.FLOAT, [1, 1, 64, 64])
fill = [helper.make_node("ReduceMean", ["image"], ["mean"], axes=[2, 3], keepdims=1), helper.make_node("Sub", ["one", "mask"], ["keep"]), helper.make_node("Mul", ["image", "keep"], ["a"]), helper.make_node("Mul", ["mean", "mask"], ["b"]), helper.make_node("Add", ["a", "b"], ["y"])]
save("lama", fill, [img, mask], [one])
a40 = helper.make_tensor("a40", TensorProto.FLOAT, [], [40.0])
zero = helper.make_tensor("zero", TensorProto.FLOAT, [], [0.0])
ab = [helper.make_node("ReduceMean", ["x"], ["m"], axes=[1], keepdims=1), helper.make_node("Mul", ["m", "zero"], ["z"]), helper.make_node("Add", ["z", "a40"], ["ya"]), helper.make_node("Concat", ["ya", "z"], ["y"], axis=1)]
save("color", ab, [x], [zero, a40])
scales = helper.make_tensor("scales", TensorProto.FLOAT, [4], [1, 1, 4, 4])
save("big", [helper.make_node("Resize", ["x", "", "scales"], ["y"], mode="nearest")], [x], [scales])
`
  execFileSync('uv', ['run', '--project', 'engine', 'python', '-c', py, out])
}

const recipe = {
  layout: 'nchw',
  range: '0..1',
  channels: 'rgb',
  multiple: 4,
  fixed: null,
  maxSide: 256,
  output: 'classes'
}
async function entry(name: string, extra: Record<string, unknown>) {
  const body = await readFile(join(dir, `${name}.onnx`))
  return {
    id: `fake-${name}`,
    group: 'Finding parts',
    name: `Fake ${name}`,
    use: 'mask',
    url: `https://models.test/${name}.onnx`,
    bytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
    licence: 'MIT',
    licenceUrl: 'https://example.com/l',
    sourceUrl: 'https://example.com/s',
    sample: `${name}.jpg`,
    recipe,
    ...extra
  }
}

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'picx-ai-models-'))
  makeModels(dir)
  server = createServer(async (req, res) => {
    const name = req.url?.slice(1)
    if (['parts.onnx', 'scene.onnx', 'lama.onnx', 'color.onnx', 'big.onnx'].includes(name ?? ''))
      return void res.end(await readFile(join(dir, name!)))
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const bundled = join(dir, 'bundled')
  await mkdir(join(bundled, 'samples'), { recursive: true })
  const models = [
    await entry('parts', {
      parts: [
        { id: 'subject', name: 'Subject', classes: [1] },
        { id: 'background', name: 'Background', classes: [0] },
        { id: 'lamp', name: 'Lamp', classes: [1] }
      ]
    }),
    await entry('scene', { parts: [{ id: 'sky', name: 'Sky', classes: [1] }] }),
    await entry('lama', {
      use: 'erase',
      group: 'Tools',
      recipe: { ...recipe, output: undefined, fixed: [64, 64] }
    }),
    await entry('color', { use: 'colorize', group: 'Tools', recipe: { ...recipe, output: 'ab' } }),
    await entry('big', {
      use: 'upscale',
      group: 'Tools',
      recipe: { ...recipe, output: undefined, scale: 4 }
    })
  ]
  await writeFile(join(bundled, 'catalog.json'), JSON.stringify({ version: 1, models }))
  lib = await mkdtemp(join(tmpdir(), 'picx-ai-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-ai-ud-'))
  // left half light grey, right half dark grey; a dark dot low in the light half (to erase)
  const light = await sharp({
    create: { width: 120, height: 160, channels: 3, background: { r: 200, g: 200, b: 200 } }
  })
    .png()
    .toBuffer()
  const dot = await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle cx="6" cy="6" r="6" fill="#3c3c3c"/></svg>'
    )
  )
    .png()
    .toBuffer()
  await sharp({
    create: { width: 240, height: 160, channels: 3, background: { r: 60, g: 60, b: 60 } }
  })
    .composite([
      { input: light, left: 0, top: 0 },
      { input: dot, left: 34, top: 139 }
    ])
    .png()
    .toFile(join(lib, 'halves.png'))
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
  await win.setViewportSize({ width: 1400, height: 900 })
  await win.evaluate((p) => window.picx.addFolderPath(p), lib)
  await expect(win.getByTestId('status')).toHaveText(/Up to date/, { timeout: 30_000 })
  id = await win.evaluate(() =>
    window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10).then((r) => r[0].id)
  )
  await win.evaluate(() => window.picx.addModel('fake-parts'))
  await expect
    .poll(
      () =>
        win.evaluate(() =>
          window.picx
            .listModels()
            .then((l) => l.find((m) => m.entry.id === 'fake-parts')!.state.kind)
        ),
      { timeout: 30_000 }
    )
    .toBe('ready')
  await win.getByTestId('tile').first().dblclick()
  await openAreas()
})

test.afterAll(async () => {
  await app?.close()
  server?.close()
})

const openAreas = async (): Promise<void> => {
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
  await win.getByRole('tab', { name: 'Areas' }).click()
}
const done = async (): Promise<void> => {
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
}
const panel = () => win.locator('.editor-panel')

/** Mean colour [r, g, b] and luma of a box of the preview, in 0–1 of it. */
const sample = (x0: number, y0: number, x1: number, y1: number) =>
  win.getByTestId('editor-canvas').evaluate(
    (c: HTMLCanvasElement, [x0, y0, x1, y1]) => {
      const t = document.createElement('canvas')
      t.width = c.width
      t.height = c.height
      const g = t.getContext('2d')!
      g.drawImage(c, 0, 0)
      const [l, tp] = [Math.floor(x0 * c.width), Math.floor(y0 * c.height)]
      const d = g.getImageData(
        l,
        tp,
        Math.max(1, Math.floor((x1 - x0) * c.width)),
        Math.max(1, Math.floor((y1 - y0) * c.height))
      ).data
      const s = [0, 0, 0]
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k] += d[i + k]
      const [r, gg, b] = s.map((v) => v / (d.length / 4))
      return { r, g: gg, b, luma: 0.2126 * r + 0.7152 * gg + 0.0722 * b }
    },
    [x0, y0, x1, y1]
  )
const left = () => sample(0.1, 0.2, 0.4, 0.8)
const right = () => sample(0.6, 0.2, 0.9, 0.8)
const save = (p: Partial<EditParams>) =>
  win.evaluate(
    ([i, e]) =>
      window.picx.saveEdits(i as number, e as never, new Uint8Array([0xff, 0xd8, 0xff, 0xd9])),
    [id, { ...DEFAULT_EDITS, ...p }] as const
  )
const subject = (extra: Record<string, unknown> = {}) => ({
  id: 'ai1',
  name: 'Subject',
  kind: 'ai',
  hidden: false,
  invert: false,
  ai: { model: 'fake-parts', parts: ['subject'] },
  strokes: { add: [], remove: [] },
  adjust: { exposure: -1.5 },
  ...extra
})

test('an AI area from a fake model darkens only the left half', async () => {
  await panel()
    .getByRole('button', { name: /^\+ Subject/ })
    .click()
  await expect(panel().getByTestId('area-item')).toHaveCount(1)
  await expect(panel().getByTestId('area-finding')).toHaveCount(0, { timeout: 30_000 })
  await panel().getByTestId('area-exposure').locator('input').fill('-150')
  await expect.poll(async () => (await left()).luma).toBeLessThan(150)
  expect(Math.abs((await right()).luma - 60)).toBeLessThan(5)
})

test('recolour changes hue but keeps brightness', async () => {
  const before = await left()
  await panel().getByRole('button', { name: 'Recolour Blue' }).click()
  await panel().getByTestId('area-recolor-strength').locator('input').fill('100')
  await expect.poll(async () => (await left()).b - (await left()).r).toBeGreaterThan(40)
  expect(Math.abs((await left()).luma - before.luma)).toBeLessThan(4)
  expect(Math.abs((await right()).luma - 60)).toBeLessThan(5)
})

test('brush remove takes part of an AI area away', async () => {
  await panel().getByRole('button', { name: 'Brush: remove' }).click()
  const c = (await win.getByTestId('editor-canvas').boundingBox())!
  await win.mouse.move(c.x + c.width * 0.1, c.y + c.height * 0.15)
  await win.mouse.down()
  await win.mouse.move(c.x + c.width * 0.4, c.y + c.height * 0.15, { steps: 6 })
  await win.mouse.up()
  await expect.poll(async () => (await sample(0.2, 0.13, 0.3, 0.17)).luma).toBeGreaterThan(185)
  expect((await sample(0.2, 0.6, 0.3, 0.7)).luma).toBeLessThan(150)
  await done()
})

test('an AI area without its model applies only its brush', async () => {
  const stroke = { pts: [[0.75, 0.5]], r: 0.05, amount: 1 }
  await save({
    areas: [
      subject({
        ai: { model: 'gone-model', parts: ['subject'] },
        strokes: { add: [stroke], remove: [] }
      })
    ] as never
  })
  await openAreas()
  await expect(win.getByTestId('area-model-missing')).toContainText('gone-model isn’t downloaded', {
    timeout: 30_000
  })
  expect(Math.abs((await left()).luma - 200)).toBeLessThan(5) // no mask: the subject is untouched
  expect((await sample(0.73, 0.48, 0.77, 0.52)).luma).toBeLessThan(40) // the brushed spot is darker
  await done()
})

test('an AI area follows a turn and a crop', async () => {
  // turned clockwise, the photo's left half (the subject) is on top; cropped to the top half, it is all there is
  await save({ rotate90: 1, crop: { x: 0, y: 0, w: 1, h: 0.5 }, areas: [subject()] as never })
  await openAreas()
  await expect(panel().getByTestId('area-finding')).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(async () => (await sample(0.1, 0.1, 0.9, 0.9)).luma).toBeLessThan(150)
  expect((await sample(0.1, 0.1, 0.9, 0.9)).luma).toBeGreaterThan(80)
  await done()
  await save({})
})

test("a missing model's button offers the download", async () => {
  await openAreas()
  const sky = panel().getByRole('button', { name: /^\+ Sky/ })
  await expect(sky).toContainText('↓')
  await sky.click()
  await expect(panel().getByTestId('area-item')).toHaveCount(1, { timeout: 30_000 })
  await expect(panel().getByTestId('area-name')).toHaveText('Sky')
  await expect(sky).not.toContainText('↓')
})

test('background blur softens only the background', async () => {
  await panel()
    .getByRole('button', { name: /^\+ Background/ })
    .click()
  await expect(panel().getByTestId('area-finding')).toHaveCount(0, { timeout: 30_000 })
  const edge = { bg: await sample(0.51, 0.3, 0.53, 0.7), fg: await sample(0.47, 0.3, 0.49, 0.7) }
  await panel().getByTestId('area-blur').locator('input').fill('100')
  // the light subject bleeds into the blurred dark background beside it; the subject itself stays sharp
  await expect
    .poll(async () => (await sample(0.51, 0.3, 0.53, 0.7)).luma)
    .toBeGreaterThan(edge.bg.luma + 15)
  expect(Math.abs((await sample(0.47, 0.3, 0.49, 0.7)).luma - edge.fg.luma)).toBeLessThan(4)
  expect(Math.abs((await sample(0.8, 0.3, 0.95, 0.7)).luma - 60)).toBeLessThan(5) // far from the edge: as it was
  await panel().getByTestId('area-blur').locator('input').fill('0')
})

test('replace with a colour', async () => {
  await panel().getByRole('button', { name: 'Replace with Green' }).click()
  await expect.poll(async () => (await right()).g).toBeGreaterThan(120)
  const r = await right()
  expect(r.r).toBeLessThan(80)
  expect(Math.abs((await left()).luma - 200)).toBeLessThan(5)
})

const exportAs = async (format: 'png' | 'jpeg', name: string): Promise<string> => {
  await win.getByRole('button', { name: 'Export…' }).click()
  await win.getByTestId('export-format').selectOption(format)
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText(`Saved as ${name}`, { timeout: 30_000 })
  await win.getByRole('button', { name: 'Close', exact: true }).click()
  return join(lib, name)
}

test('transparent PNG export has alpha 0 in the background', async () => {
  await panel().getByRole('button', { name: 'Replace with Transparent' }).click()
  await expect(win.locator('.canvas-wrap.see-through')).toHaveCount(1)
  const file = await exportAs('png', 'halves-edited.png')
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const alpha = (x: number, y: number) => data[(y * info.width + x) * info.channels + 3]
  expect(info.channels).toBe(4)
  expect(alpha(200, 80)).toBeLessThan(10)
  expect(alpha(40, 80)).toBe(255)
})

test('transparent shows on white in JPEG', async () => {
  const file = await exportAs('jpeg', 'halves-edited.jpg')
  const px = async (x: number) => {
    const { data } = await sharp(file)
      .extract({ left: x, top: 70, width: 20, height: 20 })
      .raw()
      .toBuffer({ resolveWithObject: true })
    return [...data].reduce((s, v) => s + v, 0) / data.length
  }
  expect(await px(190)).toBeGreaterThan(240) // the background: white, not black
  expect(Math.abs((await px(30)) - 200)).toBeLessThan(8)
})

/** The dot, as the preview shows it (the photo upright, untouched). */
const dot = () => sample(40 / 240 - 0.01, 145 / 160 - 0.01, 40 / 240 + 0.01, 145 / 160 + 0.01)
const brushDot = async (x = 40 / 240, y = 145 / 160): Promise<void> => {
  const c = (await win.getByTestId('editor-canvas').boundingBox())!
  await win.mouse.move(c.x + c.width * (x - 0.02), c.y + c.height * y)
  await win.mouse.down()
  await win.mouse.move(c.x + c.width * (x + 0.02), c.y + c.height * y, { steps: 4 })
  await win.mouse.up()
}

test('erase fills a dot', async () => {
  await done()
  await save({})
  await win.evaluate(() => window.picx.addModel('fake-lama'))
  await openAreas()
  await win.getByRole('tab', { name: 'Retouch' }).click()
  expect((await dot()).luma).toBeLessThan(120)
  await panel().getByTestId('tool-erase').click()
  await win.getByTestId('editor-canvas').scrollIntoViewIfNeeded()
  await brushDot()
  await expect(panel().getByTestId('erasure')).toHaveCount(1)
  await expect.poll(async () => (await dot()).luma, { timeout: 30_000 }).toBeGreaterThan(180)
})

test('each erasure undoes on its own', async () => {
  await brushDot(200 / 240, 40 / 160) // a second one, on the plain dark half
  await expect(panel().getByTestId('erasure')).toHaveCount(2)
  await expect(panel().getByTestId('erasing')).toHaveCount(0, { timeout: 30_000 })
  await panel().getByTestId('erasure').first().click() // remove the first: the dot is back
  await expect(panel().getByTestId('erasure')).toHaveCount(1)
  await expect.poll(async () => (await dot()).luma).toBeLessThan(120)
  await win.keyboard.press('ControlOrMeta+z')
  await expect(panel().getByTestId('erasure')).toHaveCount(2)
  await expect.poll(async () => (await dot()).luma).toBeGreaterThan(180)
})

test('export includes erasures', async () => {
  await win.keyboard.press('Escape') // the brush off
  const file = await exportAs('png', 'halves-edited-2.png')
  const { data } = await sharp(file)
    .extract({ left: 37, top: 142, width: 6, height: 6 })
    .raw()
    .toBuffer({ resolveWithObject: true })
  expect([...data].reduce((s, v) => s + v, 0) / data.length).toBeGreaterThan(180)
  await done()
})

test('an erasure follows a turn', async () => {
  const p = (await win.evaluate((i) => window.picx.getEdits(i).then((e) => e!.params), id))!
  await save({ rotate90: 1, erasures: p.erasures.slice(0, 1) })
  await openAreas()
  // turned clockwise, the dot at (x, y) of the photo is at (1 − y, x)
  const [x, y] = [1 - 145 / 160, 40 / 240]
  await expect
    .poll(async () => (await sample(x - 0.01, y - 0.01, x + 0.01, y + 0.01)).luma, {
      timeout: 30_000
    })
    .toBeGreaterThan(180)
  await done()
})

const reddish = async (): Promise<number> => {
  const l = await left()
  return l.r - l.g
}
const openEffects = async (): Promise<void> => {
  await win.getByRole('tab', { name: 'Adjust' }).click()
  const effects = panel().locator('summary', { hasText: 'Effects' })
  if (!(await panel().getByTestId('grain-amount').isVisible())) await effects.click()
}

test('without the model, the colourise slider offers the download and nothing changes', async () => {
  await save({ colorize: 80 })
  await openAreas()
  await openEffects()
  await expect(panel().getByTestId('colorize-download')).toContainText('↓')
  await expect(panel().getByTestId('slider-colorize')).toHaveCount(0)
  expect(Math.abs(await reddish())).toBeLessThan(4)
})

test('colourise strength mixes the model’s colours in', async () => {
  await panel().getByTestId('colorize-download').click()
  await expect(panel().getByTestId('slider-colorize')).toBeVisible({ timeout: 30_000 })
  await expect.poll(reddish, { timeout: 30_000 }).toBeGreaterThan(15)
  const at80 = await reddish()
  await panel().getByTestId('slider-colorize').locator('input').fill('30')
  await expect.poll(reddish).toBeLessThan(at80 - 5)
  expect(await reddish()).toBeGreaterThan(3)
  await done()
})

test('colourise and a style combine', async () => {
  await save({ colorize: 100, style: { id: 'fx-pixel', strength: 100 } })
  await openAreas()
  await expect.poll(reddish, { timeout: 30_000 }).toBeGreaterThan(15)
  await done()
})

test('models are grouped by what they do', async () => {
  await win.keyboard.press('Escape') // back to the library
  await win.getByRole('button', { name: /Settings/ }).click()
  await expect(win.getByRole('heading', { name: 'AI models' })).toBeVisible()
  const section = (name: string) =>
    win
      .getByTestId('model-section')
      .filter({ has: win.getByRole('heading', { name, exact: true }) })
  await expect(section('Finding parts').getByTestId('model-row')).toHaveCount(2)
  await expect(section('Tools').getByTestId('model-row')).toHaveCount(3)
  await expect(section('Finding parts')).toContainText('Fake parts')
  await expect(section('Tools')).toContainText('Fake color')
  await expect(section('Styles')).toHaveCount(0) // no style models in this catalog
})

test('enlarge is offered once its model is downloaded', async () => {
  await win.getByRole('navigation').getByRole('button', { name: /Library$/ }).click()
  await save({})
  await win.getByTestId('tile').first().dblclick()
  await openAreas()
  await win.getByRole('button', { name: 'Export…' }).click()
  await expect(win.getByTestId('export-enlarge')).toBeDisabled()
  await expect(win.getByTestId('export-enlarge-download')).toContainText('↓')
  await win.getByTestId('export-enlarge-download').click()
  await expect(win.getByTestId('export-enlarge')).toBeEnabled({ timeout: 30_000 })
  await win.getByTestId('export-dialog').getByRole('button', { name: 'Cancel' }).click()
})

test('enlarge 2× doubles the exported size', async () => {
  await win.getByRole('button', { name: 'Export…' }).click()
  await win.getByTestId('export-format').selectOption('png')
  await win.getByTestId('export-enlarge').selectOption('2')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText('Saved as halves-edited-3.png', {
    timeout: 30_000
  })
  await win.getByRole('button', { name: 'Close', exact: true }).click()
  const m = await sharp(join(lib, 'halves-edited-3.png')).metadata()
  expect([m.width, m.height]).toEqual([480, 320])
})

test('enlarge keeps transparency in PNG', async () => {
  await done()
  const bg = {
    ...subject({ id: 'bg', ai: { model: 'fake-parts', parts: ['background'] }, adjust: {} }),
    replace: { color: 'transparent' }
  }
  await save({ areas: [bg] as never })
  await openAreas()
  await expect(panel().getByTestId('area-finding')).toHaveCount(0, { timeout: 30_000 })
  await win.getByRole('button', { name: 'Export…' }).click()
  await win.getByTestId('export-format').selectOption('png')
  await win.getByTestId('export-enlarge').selectOption('4')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText('Saved as halves-edited-4.png', {
    timeout: 30_000
  })
  await win.getByRole('button', { name: 'Close', exact: true }).click()
  const { data, info } = await sharp(join(lib, 'halves-edited-4.png'))
    .raw()
    .toBuffer({ resolveWithObject: true })
  expect([info.width, info.height, info.channels]).toEqual([960, 640, 4])
  expect(data[(320 * 960 + 800) * 4 + 3]).toBeLessThan(10)
  expect(data[(320 * 960 + 100) * 4 + 3]).toBe(255)
})
