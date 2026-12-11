import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'fs/promises'
import { createServer, type Server } from 'http'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import sharp from 'sharp'
import { DEFAULT_EDITS, type EditParams } from '../src/shared/edits'
import type {} from '../src/preload/index.d'
import { skipWithoutWebGL } from './webgl'

// Tap to select, depth (near/far areas, haze, lens blur), fix shake and replacing with a photo, with tiny fake models.

let app: ElectronApplication
let win: Page
let server: Server
let dir: string
let lib: string
let id: number

/**
 * `select`: EfficientSAM's shape; three candidates (the bright half, everything, nothing) scored 0.9, 0.1, 0.5.
 * `depth`: nearness as Depth Anything gives it: the brightest channel (the light half, and the red dot on it, are near).
 * `shake`: makes every picture half as bright plus a quarter.
 * `restore`: gives back a black face. `faceparts`: face parsing's shape, with every place of a face "upper lip".
 */
function makeModels(out: string): void {
  const py = `
import sys, onnx
from onnx import TensorProto, helper
out = sys.argv[1]
def save(name, nodes, inputs, outputs, inits=()):
    g = helper.make_graph(nodes, name, inputs, outputs, initializer=list(inits))
    m = helper.make_model(g, opset_imports=[helper.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, f"{out}/{name}.onnx")
c = lambda n, v: helper.make_tensor(n, TensorProto.FLOAT, [], [v])
y = [helper.make_tensor_value_info("y", TensorProto.FLOAT, None)]
x = helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 3, "H", "W"])
ins = [helper.make_tensor_value_info("img", TensorProto.FLOAT, [1, 3, 64, 64]),
       helper.make_tensor_value_info("pts", TensorProto.FLOAT, [1, 1, 6, 2]),
       helper.make_tensor_value_info("lab", TensorProto.FLOAT, [1, 1, 6])]
outs = [helper.make_tensor_value_info("masks", TensorProto.FLOAT, None), helper.make_tensor_value_info("iou", TensorProto.FLOAT, None)]
nodes = [
    helper.make_node("ReduceMean", ["img"], ["b"], axes=[1], keepdims=1),
    helper.make_node("Sub", ["b", "half"], ["d"]), helper.make_node("Mul", ["d", "ten"], ["c0"]),
    helper.make_node("Mul", ["b", "zero"], ["z"]), helper.make_node("Add", ["z", "one"], ["c1"]), helper.make_node("Sub", ["z", "one"], ["c2"]),
    helper.make_node("Concat", ["c0", "c1", "c2"], ["m"], axis=1), helper.make_node("Unsqueeze", ["m", "ax0"], ["masks"]),
    helper.make_node("ReduceSum", ["pts"], ["sp"], keepdims=0), helper.make_node("ReduceSum", ["lab"], ["sl"], keepdims=0),
    helper.make_node("Add", ["sp", "sl"], ["s"]), helper.make_node("Mul", ["s", "zero"], ["s0"]), helper.make_node("Add", ["scores", "s0"], ["iou"]),
]
save("select", nodes, ins, outs, [c("half", 0.5), c("ten", 10.0), c("zero", 0.0), c("one", 1.0),
     helper.make_tensor("ax0", TensorProto.INT64, [1], [0]), helper.make_tensor("scores", TensorProto.FLOAT, [1, 1, 3], [0.9, 0.1, 0.5])])
save("depth", [helper.make_node("ReduceMax", ["x"], ["y"], axes=[1], keepdims=0)], [x], y)
save("shake", [helper.make_node("Mul", ["x", "half"], ["h"]), helper.make_node("Add", ["h", "quarter"], ["y"])], [x], y, [c("half", 0.5), c("quarter", 0.25)])
save("restore", [helper.make_node("Mul", ["x", "zero"], ["z"]), helper.make_node("Sub", ["z", "one"], ["y"])], [x], y, [c("zero", 0.0), c("one", 1.0)])
cls = helper.make_tensor("cls", TensorProto.FLOAT, [1, 19, 1, 1], [1.0 if i == 11 else 0.0 for i in range(19)])
save("faceparts", [helper.make_node("AveragePool", ["x"], ["p"], kernel_shape=[4, 4], strides=[4, 4]), helper.make_node("ReduceMean", ["p"], ["m"], axes=[1], keepdims=1), helper.make_node("Mul", ["m", "zero"], ["z"]), helper.make_node("Add", ["z", "cls"], ["y"])], [x], y, [c("zero", 0.0), cls])
`
  execFileSync('uv', ['run', '--project', 'engine', 'python', '-c', py, out])
}

const base = { layout: 'nchw', range: '0..1', channels: 'rgb', fixed: null }
async function entry(name: string, use: string, recipe: Record<string, unknown>) {
  const body = await readFile(join(dir, `${name}.onnx`))
  return {
    id: `fake-${name}`,
    group: 'Tools',
    name: `Fake ${name}`,
    use,
    url: `https://models.test/${name}.onnx`,
    bytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
    licence: 'MIT',
    licenceUrl: 'https://example.com/l',
    sourceUrl: 'https://example.com/s',
    sample: `${name}.jpg`,
    recipe: { ...base, ...recipe }
  }
}

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'picx-ai2-models-'))
  makeModels(dir)
  server = createServer(async (req, res) => {
    const name = req.url?.slice(1)
    if (['select.onnx', 'depth.onnx', 'shake.onnx', 'restore.onnx', 'faceparts.onnx'].includes(name ?? ''))
      return void res.end(await readFile(join(dir, name!)))
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const bundled = join(dir, 'bundled')
  await mkdir(join(bundled, 'samples'), { recursive: true })
  const models = [
    await entry('select', 'select', { multiple: 1, fixed: [64, 64], maxSide: 64 }),
    await entry('depth', 'depth', { multiple: 14, maxSide: 98 }),
    await entry('shake', 'deblur', { multiple: 8, maxSide: 256 }),
    await entry('restore', 'restore', { range: '-1..1', multiple: 1, fixed: [512, 512], maxSide: 512 }),
    {
      ...(await entry('faceparts', 'mask', {
        norm: 'imagenet',
        multiple: 1,
        fixed: [512, 512],
        maxSide: 512,
        output: 'classes',
        faces: true
      })),
      parts: [
        { id: 'lips', name: 'Lips', classes: [11, 12] },
        { id: 'teeth', name: 'Teeth and mouth', classes: [10] }
      ]
    }
  ]
  await writeFile(join(bundled, 'catalog.json'), JSON.stringify({ version: 1, models }))
  lib = await mkdtemp(join(tmpdir(), 'picx-ai2-lib-'))
  const ud = await mkdtemp(join(tmpdir(), 'picx-ai2-ud-'))
  // left half light grey (near), right half dark grey (far); a red dot in the light half (as near as it)
  const light = await sharp({
    create: { width: 120, height: 160, channels: 3, background: { r: 200, g: 200, b: 200 } }
  })
    .png()
    .toBuffer()
  const dot = await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="4" fill="#c83c3c"/></svg>'
    )
  )
    .png()
    .toBuffer()
  await sharp({
    create: { width: 240, height: 160, channels: 3, background: { r: 60, g: 60, b: 60 } }
  })
    .composite([
      { input: light, left: 0, top: 0 },
      { input: dot, left: 56, top: 76 }
    ])
    .png()
    .toFile(join(lib, 'halves.png'))
  await copyFile(resolve('engine/tests/fixtures/face.jpg'), join(lib, 'face.jpg')) // NASA, public domain
  // a plain blue "sky", to show in an area
  await sharp({
    create: { width: 200, height: 100, channels: 3, background: { r: 40, g: 90, b: 230 } }
  })
    .png()
    .toFile(join(lib, 'sky.png'))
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
    window.picx
      .queryMedia({ sort: 'taken_desc' }, 0, 10)
      .then((r) => r.find((m) => m.name === 'halves.png')!.id)
  )
  await openEditor()
})

test.afterAll(async () => {
  await app?.close()
  server?.close()
})

const openEditor = async (): Promise<void> => {
  if (await win.getByTestId('editor').isVisible()) {
    // left open by an earlier test that failed: close it without saving
    await win.getByTestId('editor').getByRole('button', { name: 'Cancel' }).click()
    const discard = win.getByRole('button', { name: 'Discard' })
    if (await discard.isVisible().catch(() => false)) await discard.click()
    await expect(win.getByTestId('editor')).toBeHidden()
  }
  if (!(await win.getByTestId('viewer').isVisible()))
    await win.locator(`[data-testid="tile"][data-id="${id}"]`).dblclick()
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
}
const done = async (): Promise<void> => {
  await win.getByTestId('editor-done').click()
  await expect(win.getByTestId('editor')).toBeHidden()
}
const panel = () => win.locator('.editor-panel')
const tab = (name: string) => win.getByRole('tab', { name }).click()

/** Mean colour and luma of a box of the preview, in 0–1 of it. */
const sample = (x0: number, y0: number, x1: number, y1: number) =>
  win.getByTestId('editor-canvas').evaluate(
    (c: HTMLCanvasElement, [x0, y0, x1, y1]) => {
      const t = document.createElement('canvas')
      t.width = c.width
      t.height = c.height
      const g = t.getContext('2d')!
      g.drawImage(c, 0, 0)
      const d = g.getImageData(
        Math.floor(x0 * c.width),
        Math.floor(y0 * c.height),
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
const left = () => sample(0.05, 0.05, 0.15, 0.3)
const right = () => sample(0.6, 0.2, 0.9, 0.8)
/** The dot, as the preview shows it. */
const dot = () => sample(60 / 240 - 0.005, 80 / 160 - 0.008, 60 / 240 + 0.005, 80 / 160 + 0.008)
const save = (p: Partial<EditParams>) =>
  win.evaluate(
    ([i, e]) =>
      window.picx.saveEdits(i as number, e as never, new Uint8Array([0xff, 0xd8, 0xff, 0xd9])),
    [id, { ...DEFAULT_EDITS, ...p }] as const
  )
const ready = (model: string) =>
  expect
    .poll(
      () =>
        win.evaluate(
          (m) =>
            window.picx.listModels().then((l) => l.find((x) => x.entry.id === m)!.state.kind),
          model
        ),
      { timeout: 30_000 }
    )
    .toBe('ready')
const clickPhoto = async (x: number, y: number) => {
  const c = (await win.getByTestId('editor-canvas').boundingBox())!
  await win.mouse.click(c.x + c.width * x, c.y + c.height * y)
}

test('tap to select: the button offers the download, a click selects the thing under it', async () => {
  await tab('Areas')
  const add = panel().getByTestId('add-tap')
  await expect(add).toContainText('↓')
  await add.click()
  await ready('fake-select')
  await expect(panel().getByTestId('tap-hint')).toContainText('Click what you want')
  await clickPhoto(0.25, 0.3)
  await expect(win.getByTestId('tap-point')).toHaveCount(1)
  await expect(panel().getByTestId('area-finding')).toHaveCount(0, { timeout: 30_000 })
  await panel().getByTestId('area-exposure').locator('input').fill('-150')
  await expect.poll(async () => (await left()).luma).toBeLessThan(150)
  expect(Math.abs((await right()).luma - 60)).toBeLessThan(5)
})

test('larger and smaller step through the candidates', async () => {
  await expect(panel().getByTestId('tap-smaller')).toBeEnabled()
  await panel().getByTestId('tap-larger').click() // everything
  await expect.poll(async () => (await right()).luma).toBeLessThan(40)
  await expect(panel().getByTestId('tap-larger')).toBeDisabled()
  await panel().getByTestId('tap-smaller').click()
  await expect.poll(async () => (await right()).luma).toBeGreaterThan(55)
  await panel().getByTestId('tap-smaller').click() // nothing
  await expect.poll(async () => (await left()).luma).toBeGreaterThan(190)
  await panel().getByTestId('tap-larger').click()
})

test('replace a selection with another photo', async () => {
  await panel().getByTestId('replace-photo').click()
  const picker = win.locator('dialog.video-picker')
  await expect(picker).toBeVisible()
  await picker.getByRole('button', { name: 'sky.png' }).click()
  await expect.poll(async () => (await left()).b - (await left()).r, { timeout: 30_000 }).toBeGreaterThan(60)
  expect(Math.abs((await right()).luma - 60)).toBeLessThan(5)
  await done()
  const p = await win.evaluate((i) => window.picx.getEdits(i).then((e) => e!.params), id)
  expect(p.areas[0].ai?.points).toHaveLength(1)
  expect(p.areas[0].replace).toEqual({ photo: expect.any(Number) })
})

test('a near area changes only what is close', async () => {
  await save({})
  await openEditor()
  await tab('Areas')
  await panel().getByTestId('add-near').click()
  await ready('fake-depth')
  await panel().getByTestId('area-exposure').locator('input').fill('-150')
  await expect.poll(async () => (await left()).luma, { timeout: 30_000 }).toBeLessThan(150)
  expect(Math.abs((await right()).luma - 60)).toBeLessThan(5)
  // the band moved to the far end: now only the dark half
  await panel().getByTestId('depth-to').locator('input').fill('100')
  await panel().getByTestId('depth-from').locator('input').fill('70')
  await expect.poll(async () => (await left()).luma).toBeGreaterThan(190)
  expect((await right()).luma).toBeLessThan(40)
  await done()
})

const openDetail = async (): Promise<void> => {
  await tab('Adjust')
}
/** The model behind this download button, downloaded (a test that ran before may have done it already). */
const need = async (model: string, button: string): Promise<void> => {
  const b = panel().getByTestId(button)
  if (await b.isVisible()) await b.click()
  await ready(model)
}

test('haze: fog brightens the distance and leaves what is near', async () => {
  await save({})
  await openEditor()
  await openDetail()
  await need('fake-depth', 'haze-download')
  await panel().getByTestId('slider-haze').locator('input').fill('100')
  await expect.poll(async () => (await right()).luma, { timeout: 30_000 }).toBeGreaterThan(100)
  expect(Math.abs((await left()).luma - 200)).toBeLessThan(6)
  // clearing: the far half is itself the colour of the air (the brightest far away), so it stays; so does the near half
  await panel().getByTestId('slider-haze').locator('input').fill('-100')
  await expect.poll(async () => Math.abs((await right()).luma - 60)).toBeLessThan(6)
  expect(Math.abs((await left()).luma - 200)).toBeLessThan(6)
  await panel().getByTestId('slider-haze').locator('input').fill('0')
})

test('lens blur: focused near, the near dot stays sharp; focused far, it blurs', async () => {
  const lens = panel().locator('summary', { hasText: 'Lens blur' })
  if (!(await panel().getByTestId('lens-amount').isVisible())) await lens.click()
  await need('fake-depth', 'lens-download')
  await panel().getByTestId('lens-amount').locator('input').fill('100') // first: focuses on the middle of the photo
  await panel().getByTestId('lens-focus').locator('input').fill('0')
  await win.waitForTimeout(200)
  const sharp = await dot()
  expect(sharp.luma).toBeLessThan(110)
  await panel().getByTestId('lens-focus').locator('input').fill('100')
  await expect.poll(async () => (await dot()).luma).toBeGreaterThan(sharp.luma + 30)
  // picking the focus on the light half brings it back into focus
  await panel().getByTestId('pick-focus').click()
  await clickPhoto(0.1, 0.2)
  await expect.poll(async () => (await dot()).luma).toBeLessThan(sharp.luma + 8)
  await done()
  const p = await win.evaluate((i) => window.picx.getEdits(i).then((e) => e!.params), id)
  expect(p.lensBlur.amount).toBe(100)
  expect(p.lensBlur.focus).toBeLessThan(0.1)
})

test('fix shake mixes in the model’s picture', async () => {
  await save({})
  await openEditor()
  await openDetail()
  await need('fake-shake', 'deblur-download')
  await panel().getByTestId('slider-deblur').locator('input').fill('100')
  // half as bright plus a quarter: 200 → 164, 60 → 94
  await expect.poll(async () => (await left()).luma, { timeout: 30_000 }).toBeLessThan(175)
  expect((await right()).luma).toBeGreaterThan(85)
  await panel().getByTestId('slider-deblur').locator('input').fill('50')
  await expect.poll(async () => (await left()).luma).toBeGreaterThan(176)
  await done()
})

test('export includes depth effects and fixed shake', async () => {
  await save({})
  await openEditor()
  await openDetail()
  await need('fake-depth', 'haze-download')
  await need('fake-shake', 'deblur-download')
  await win.getByTestId('editor').getByRole('button', { name: 'Cancel' }).click()
  await save({ deblur: 100, haze: 100 })
  await openEditor()
  await expect.poll(async () => (await right()).luma, { timeout: 30_000 }).toBeGreaterThan(110)
  await win.getByRole('button', { name: 'Export…' }).click()
  await win.getByTestId('export-format').selectOption('png')
  await win.getByTestId('export-go').click()
  await expect(win.getByTestId('export-done')).toHaveText('Saved as halves-edited.png', {
    timeout: 30_000
  })
  await win.getByRole('button', { name: 'Close', exact: true }).click()
  const px = async (x: number) => {
    const { data } = await sharp(join(lib, 'halves-edited.png'))
      .extract({ left: x, top: 20, width: 10, height: 10 })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    return [...data].reduce((s, v) => s + v, 0) / data.length
  }
  expect(await px(10)).toBeLessThan(175) // fixed shake on the near half
  expect(await px(200)).toBeGreaterThan(110) // fog on the far half
  await done()
})

// --- portrait tools ------------------------------------------------------------------------------------------------
const openFace = async (): Promise<void> => {
  if (await win.getByTestId('editor').isVisible()) await done()
  if (await win.getByTestId('viewer').isVisible()) await win.keyboard.press('Escape')
  const faceId = await win.evaluate(() =>
    window.picx.queryMedia({ sort: 'taken_desc' }, 0, 10).then((r) => r.find((m) => m.name === 'face.jpg')!.id)
  )
  await win.locator(`[data-testid="tile"][data-id="${faceId}"]`).dblclick()
  await win.getByTestId('edit').click()
  await expect(win.getByTestId('editor-canvas')).toBeVisible()
}
/** The middle of the photo (the face) and a corner (none). */
const middle = (): ReturnType<typeof sample> => sample(0.4, 0.3, 0.6, 0.5)
const corner = (): ReturnType<typeof sample> => sample(0.01, 0.01, 0.06, 0.06)

test('restore faces: only the face changes, as strongly as asked', async () => {
  await openFace()
  await openDetail()
  const before = { middle: await middle(), corner: await corner() }
  await need('fake-restore', 'restore-download')
  await panel().getByTestId('slider-restore').locator('input').fill('100')
  await expect.poll(async () => (await middle()).luma, { timeout: 30_000 }).toBeLessThan(before.middle.luma - 40)
  expect(Math.abs((await corner()).luma - before.corner.luma)).toBeLessThan(4)
  const full = (await middle()).luma
  await panel().getByTestId('slider-restore').locator('input').fill('40')
  await expect.poll(async () => (await middle()).luma).toBeGreaterThan(full + 15)
  await panel().getByTestId('slider-restore').locator('input').fill('0')
  await expect.poll(async () => Math.abs((await middle()).luma - before.middle.luma)).toBeLessThan(4)
})

test('face parts: lips from the More parts menu, with smoothing, on the face only', async () => {
  await tab('Areas')
  await panel().getByLabel('More parts').selectOption({ label: 'Lips' })
  await ready('fake-faceparts')
  await expect(panel().getByTestId('area-name')).toHaveText('Lips')
  await expect(panel().getByTestId('area-finding')).toHaveCount(0, { timeout: 30_000 })
  const before = { middle: await middle(), corner: await corner() }
  await panel().getByTestId('area-exposure').locator('input').fill('-150')
  await expect.poll(async () => (await middle()).luma).toBeLessThan(before.middle.luma - 15)
  expect(Math.abs((await corner()).luma - before.corner.luma)).toBeLessThan(4)
  await expect(panel().getByTestId('area-smooth')).toBeVisible()
  await panel().getByTestId('area-smooth').locator('input').fill('100')
  await done()
})

