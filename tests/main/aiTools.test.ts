import { existsSync } from 'fs'
import { mkdir, mkdtemp, readFile, utimes, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import sharp from 'sharp'
import { describe, expect, test } from 'vitest'
import {
  AiService,
  aiResponse,
  parsePoints,
  pointsSpec,
  strokesHash
} from '../../src/main/models/aiTools'
import { CatalogSource } from '../../src/main/models/catalog'
import { ModelStore } from '../../src/main/models/store'

const recipe = {
  layout: 'nchw',
  range: '0..1',
  channels: 'rgb',
  multiple: 8,
  fixed: null,
  maxSide: 512
}
const entry = (id: string, use: string, extra: Record<string, unknown> = {}) => ({
  id,
  group: 'Tools',
  name: id,
  use,
  url: `https://models.test/${id}.onnx`,
  bytes: 1,
  sha256: `${id.length}`.repeat(64).slice(0, 64),
  licence: 'MIT',
  licenceUrl: 'https://example.com/l',
  sourceUrl: 'https://example.com/s',
  sample: `${id}.jpg`,
  recipe,
  ...extra
})
const stroke = { pts: [[0.5, 0.5]] as [number, number][], r: 0.05, amount: 1 }

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'picx-ai-'))
  const bundled = join(root, 'bundled')
  await mkdir(bundled, { recursive: true })
  const models = [
    entry('scene', 'mask', {
      parts: [
        { id: 'sky', name: 'Sky', classes: [2] },
        { id: 'water', name: 'Water', classes: [21, 26] }
      ],
      recipe: { ...recipe, output: 'classes' }
    }),
    entry('cutout', 'mask', {
      parts: [{ id: 'subject', name: 'Subject', classes: [1] }],
      recipe: { ...recipe, output: 'alpha' }
    }),
    entry('lama', 'erase', { recipe: { ...recipe, fixed: [512, 512] } }),
    entry('ddcolor', 'colorize', { recipe: { ...recipe, output: 'ab' } }),
    entry('esrgan', 'upscale', { recipe: { ...recipe, scale: 4 } }),
    entry('esam', 'select', { recipe: { ...recipe, fixed: [1024, 1024] } }),
    entry('dav2', 'depth'),
    entry('nafnet', 'deblur'),
    entry('gfpgan', 'restore')
  ]
  await writeFile(join(bundled, 'catalog.json'), JSON.stringify({ version: 1, models }))
  const dir = join(root, 'models')
  await mkdir(dir, { recursive: true })
  for (const m of ['scene', 'lama', 'ddcolor', 'esrgan', 'esam', 'dav2', 'nafnet', 'gfpgan'])
    await writeFile(join(dir, `${m}.onnx`), 'model')
  const catalog = new CatalogSource({ bundled, dir, remote: null })
  const cache = join(root, 'cache')
  const store = new ModelStore({ dir, catalog, styledCache: join(cache, 'styled') })
  const photo = join(root, 'photo.jpg')
  await sharp({ create: { width: 40, height: 30, channels: 3, background: '#808080' } })
    .jpeg()
    .toFile(photo)
  const calls: Record<string, unknown>[] = []
  const engine = {
    call: async (method: string, p: Record<string, unknown>) => {
      calls.push({ method, ...p })
      await new Promise((r) => setTimeout(r, 30))
      if (method === 'upscale') {
        await sharp(String(p.png)).resize(80, 60).png().toFile(String(p.out))
        return { width: 80, height: 60 }
      }
      if (method === 'select') {
        for (const [k, c] of ['#000000', '#808080', '#ffffff'].entries())
          await sharp({ create: { width: 40, height: 30, channels: 3, background: c } })
            .png()
            .toFile(`${p.out}-${k}.png`)
        return { best: 2 }
      }
      await sharp({ create: { width: 40, height: 30, channels: 3, background: '#ff0000' } })
        .png()
        .toFile(String(p.out))
      return method === 'erase' ? { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } : { width: 40, height: 30 }
    }
  }
  const ai = new AiService({
    cache,
    store,
    catalog,
    engine,
    source: async (t) => (t === '7' ? photo : null)
  })
  return { ai, calls, photo, root, cache }
}

describe('AiService', () => {
  test('a mask is made once and reused', async () => {
    const { ai, calls } = await setup()
    const [a, b] = await Promise.all([
      ai.mask('7', 'scene', ['water', 'sky']),
      ai.mask('7', 'scene', ['sky', 'water'])
    ])
    expect(calls).toHaveLength(1) // two identical requests share one job
    expect(calls[0]).toMatchObject({
      method: 'mask',
      recipe: { output: 'classes' },
      parts: [[2], [21, 26]]
    })
    expect(a).toEqual(b)
    expect('file' in a && existsSync(a.file) && a.file.endsWith('-sky+water.png')).toBe(true)
    await ai.mask('7', 'scene', ['sky', 'water'])
    expect(calls).toHaveLength(1)
  })

  test('a mask is kept when its model is updated', async () => {
    const { ai, calls } = await setup()
    const a = await ai.mask('7', 'scene', ['sky'])
    const cat = (
      ai as unknown as {
        opts: { catalog: { current(): { models: { id: string; sha256: string }[] } } }
      }
    ).opts.catalog
    const entry = cat.current().models.find((m) => m.id === 'scene')!
    entry.sha256 = 'f'.repeat(64) // a new version of the model
    expect(await ai.mask('7', 'scene', ['sky'])).toEqual(a)
    expect(calls).toHaveLength(1)
  })

  test('a changed photo gets a new mask', async () => {
    const { ai, calls, photo } = await setup()
    await ai.mask('7', 'scene', ['sky'])
    await utimes(photo, new Date(), new Date(Date.now() + 60_000))
    await ai.mask('7', 'scene', ['sky'])
    expect(calls).toHaveLength(2)
  })

  test('unknown part, model or photo says what is missing', async () => {
    const { ai } = await setup()
    expect(await ai.mask('7', 'scene', ['moon'])).toEqual({ missing: 'part' })
    expect(await ai.mask('7', 'cutout', ['subject'])).toEqual({ missing: 'model' }) // not downloaded
    expect(await ai.mask('7', 'lama', ['sky'])).toEqual({ missing: 'model' }) // not a mask model
    expect(await ai.mask('8', 'scene', ['sky'])).toEqual({ missing: 'photo' })
    expect(await ai.mask('../x', 'scene', ['sky'])).toEqual({ missing: 'photo' })
  })

  test('colourise and erase use the downloaded model of their kind', async () => {
    const { ai, calls } = await setup()
    expect('file' in (await ai.colorized('7'))).toBe(true)
    expect(calls[0]).toMatchObject({ method: 'colorize', recipe: { output: 'ab' } })
    const e = await ai.erasure('7', [stroke])
    expect(e).toMatchObject({
      hash: strokesHash([stroke]),
      box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }
    })
    expect(calls[1]).toMatchObject({ method: 'erase', strokes: [stroke] })
    await ai.erasure('7', [stroke])
    expect(calls).toHaveLength(2)
    expect(strokesHash([stroke])).toMatch(/^[0-9a-f]{16}$/)
    expect(strokesHash([{ ...stroke, r: 0.06 }])).not.toBe(strokesHash([stroke]))
  })

  test('enlarge sends the picture to the engine and gives back the result', async () => {
    const { ai, calls, root } = await setup()
    const png = await sharp({
      create: { width: 40, height: 30, channels: 4, background: '#00ff0080' }
    })
      .png()
      .toBuffer()
    const out = await ai.enlarge(new Uint8Array(png), 2)
    expect((await sharp(Buffer.from(out)).metadata()).width).toBe(80)
    expect(calls[0]).toMatchObject({ method: 'upscale', scale: 2, recipe: { scale: 4 } })
    expect(existsSync(String(calls[0].png))).toBe(false) // temporary files are removed
    expect(root).toBeTruthy()
  })
})

describe('aiResponse', () => {
  test('masks, colourised pictures and erase patches are served; 404 with what is missing', async () => {
    const { ai } = await setup()
    const ok = await aiResponse('picx://mask/7/scene/sky+water', ai)
    expect(ok?.status).toBe(200)
    expect(ok?.headers.get('content-type')).toBe('image/png')
    expect((await aiResponse('picx://mask/7/scene/moon', ai))?.headers.get('x-picx-missing')).toBe(
      'part'
    )
    expect((await aiResponse('picx://colorized/7', ai))?.status).toBe(200)
    const { hash } = (await ai.erasure('7', [stroke])) as { hash: string }
    const patch = await aiResponse(`picx://erase/7/${hash}`, ai)
    expect(patch?.status).toBe(200)
    expect(patch?.headers.get('x-picx-box')).toBe('0.25,0.25,0.5,0.5')
    expect(
      (await aiResponse(`picx://erase/7/${'0'.repeat(16)}`, ai))?.headers.get('x-picx-missing')
    ).toBe('patch')
    expect((await aiResponse('picx://mask/../etc/scene/sky', ai))?.status).toBe(404)
    expect(await aiResponse('picx://styled/7/x', ai)).toBeNull()
  })

  test('an engine failure is a 500 with the reason', async () => {
    const { ai } = await setup()
    ;(ai as unknown as { opts: { engine: { call: () => Promise<never> } } }).opts.engine.call =
      async () => {
        throw new Error('ValueError: the model could not be loaded')
      }
    const r = await aiResponse('picx://mask/7/scene/sky', ai)
    expect(r?.status).toBe(500)
    expect(await r?.text()).toMatch(/could not be loaded/)
  })
})

describe('reading back', () => {
  test('the box of an erase patch is kept beside it', async () => {
    const { ai, cache } = await setup()
    const e = (await ai.erasure('7', [stroke])) as { file: string }
    expect(JSON.parse(await readFile(e.file.replace(/\.png$/, '.json'), 'utf8'))).toEqual({
      x: 0.25,
      y: 0.25,
      w: 0.5,
      h: 0.5
    })
    expect(e.file.startsWith(join(cache, 'erase'))).toBe(true)
  })

  test('tap to select: three candidates made once per set of clicks, the best one by default', async () => {
    const { ai, calls } = await setup()
    const pts = [
      { x: 0.25, y: 0.5, on: true },
      { x: 0.75, y: 0.1, on: false }
    ]
    const r = await ai.select('7', 'esam', pts)
    expect('files' in r && r.files.length === 3 && r.best === 2).toBe(true)
    expect(calls[0]).toMatchObject({ method: 'select', points: pts })
    await ai.select('7', 'esam', pts)
    expect(calls).toHaveLength(1)
    await ai.select('7', 'esam', pts.slice(0, 1))
    expect(calls).toHaveLength(2)
    expect(await ai.select('7', 'dav2', pts)).toEqual({ missing: 'model' })

    const spec = pointsSpec(pts)
    expect(spec).toBe('0.25~0.5~1_0.75~0.1~0')
    expect(parsePoints(spec)).toEqual(pts)
    expect(parsePoints('1.5~0~1')).toBeNull()
    expect(parsePoints(Array(7).fill('0~0~1').join('_'))).toBeNull()
    const auto = await aiResponse(`picx://select/7/esam/${spec}/auto`, ai)
    expect(auto!.status).toBe(200)
    expect(auto!.headers.get('x-picx-pick')).toBe('2')
    const { data } = await sharp(new Uint8Array(await auto!.arrayBuffer()))
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect(data[0]).toBe(255)
    const small = await aiResponse(`picx://select/7/esam/${spec}/0`, ai)
    expect(small!.headers.get('x-picx-pick')).toBe('0')
    expect((await aiResponse(`picx://select/7/esam/${spec}/3`, ai))!.status).toBe(404)
    expect((await aiResponse(`picx://select/7/esam/nope/auto`, ai))!.status).toBe(404)
  })

  test('depth and fixed shake are made once per photo by their downloaded models', async () => {
    const { ai, calls } = await setup()
    const d = await ai.depth('7')
    await ai.depth('7')
    const s = await ai.deblurred('7')
    await ai.restored('7')
    expect(calls.map((c) => c.method)).toEqual(['depth', 'deblur', 'restore'])
    expect((await aiResponse('picx://restored/7', ai))!.status).toBe(200)
    expect('file' in d && d.file.includes('/depth/')).toBe(true)
    expect('file' in s && s.file.includes('/deblurred/')).toBe(true)
    expect((await aiResponse('picx://depth/7', ai))!.status).toBe(200)
    expect((await aiResponse('picx://deblurred/7', ai))!.status).toBe(200)
    const gone = await aiResponse('picx://depth/8', ai)
    expect([gone!.status, gone!.headers.get('x-picx-missing')]).toEqual([404, 'photo'])
  })
})
