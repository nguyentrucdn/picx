import { existsSync } from 'fs'
import { mkdir, mkdtemp, utimes, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import sharp from 'sharp'
import { describe, expect, test } from 'vitest'
import { CatalogSource } from '../../src/main/models/catalog'
import { ModelStore } from '../../src/main/models/store'
import { StyledService, styledResponse } from '../../src/main/models/styled'

const recipe = { layout: 'nchw', range: '0..255', channels: 'rgb', multiple: 4, fixed: null, maxSide: 512 }
const entry = (id: string, extra = {}) => ({
  id, group: 'Paintings', name: id, use: 'style', url: `https://models.test/${id}.onnx`, bytes: 1, sha256: 'a'.repeat(64),
  licence: 'BSD-3', licenceUrl: 'https://example.com/l', sourceUrl: 'https://example.com/s', sample: `${id}.jpg`,
  recipe: { ...recipe, ...extra }
})

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'picx-styled-'))
  const bundled = join(root, 'bundled')
  await mkdir(bundled, { recursive: true })
  await writeFile(join(bundled, 'catalog.json'), JSON.stringify({ version: 1, models: [entry('paint-a'), entry('own', { styleImage: { size: 256 } })] }))
  const dir = join(root, 'models')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'paint-a.onnx'), 'model')
  await writeFile(join(dir, 'own.onnx'), 'model')
  const catalog = new CatalogSource({ bundled, dir, remote: null })
  const cache = join(root, 'cache', 'styled')
  const store = new ModelStore({ dir, catalog, styledCache: cache })
  const photo = join(root, 'photo.jpg')
  await sharp({ create: { width: 40, height: 30, channels: 3, background: '#808080' } }).jpeg().toFile(photo)
  const calls: Record<string, unknown>[] = []
  const engine = {
    call: async (method: string, p: Record<string, unknown>) => {
      calls.push({ method, ...p })
      await new Promise((r) => setTimeout(r, 30))
      await sharp({ create: { width: 40, height: 30, channels: 3, background: '#ff0000' } }).png().toFile(String(p.out))
      return { width: 40, height: 30 }
    }
  }
  const styled = new StyledService({
    cache, refs: join(dir, 'refs'), store, catalog, engine,
    source: async (t) => (t === '7' || t === 'clip-0123456789abcdef' ? photo : null)
  })
  return { styled, calls, photo, root, dir }
}

describe('StyledService', () => {
  test('get asks the engine once and then serves the cache', async () => {
    const { styled, calls, dir } = await setup()
    const [a, b] = await Promise.all([styled.get('7', 'paint-a'), styled.get('7', 'paint-a')])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: 'stylize', model: join(dir, 'paint-a.onnx'), recipe })
    expect(a).toEqual(b)
    expect('file' in a && existsSync(a.file)).toBe(true)
    await styled.get('7', 'paint-a')
    expect(calls).toHaveLength(1)
  })

  test('a changed photo (mtime) is styled again', async () => {
    const { styled, calls, photo } = await setup()
    await styled.get('7', 'paint-a')
    await utimes(photo, new Date(), new Date(Date.now() + 60_000))
    await styled.get('7', 'paint-a')
    expect(calls).toHaveLength(2)
  })

  test('missing model, photo or ref is reported, not thrown', async () => {
    const { styled } = await setup()
    expect(await styled.get('7', 'not-downloaded')).toEqual({ missing: 'model' })
    expect(await styled.get('8', 'paint-a')).toEqual({ missing: 'photo' })
    expect(await styled.get('7', 'own')).toEqual({ missing: 'ref' })
    expect(await styled.get('7', 'own', 'f'.repeat(16))).toEqual({ missing: 'ref' })
  })

  test('addRef stores a 1024px JPEG and returns the same ref for the same picture', async () => {
    const { styled, calls, root } = await setup()
    const pic = join(root, 'painting.png')
    await sharp({ create: { width: 3000, height: 1500, channels: 3, background: '#2040ff' } }).png().toFile(pic)
    const ref = await styled.addRef(pic)
    expect(ref).toMatch(/^[0-9a-f]{16}$/)
    expect(await styled.addRef(pic)).toBe(ref)
    const meta = await sharp(join(root, 'models', 'refs', `${ref}.jpg`)).metadata()
    expect(Math.max(meta.width!, meta.height!)).toBe(1024)
    const r = await styled.get('clip-0123456789abcdef', 'own', ref)
    expect('file' in r).toBe(true)
    expect(calls[0].style_image).toBe(join(root, 'models', 'refs', `${ref}.jpg`))
  })

  test('an engine failure is reported as an error', async () => {
    const { styled } = await setup()
    ;(styled as unknown as { opts: { engine: { call: () => Promise<never> } } }).opts.engine.call = async () => {
      throw new Error('ValueError: the model could not be loaded')
    }
    await expect(styled.get('7', 'paint-a')).rejects.toThrow(/could not be loaded/)
  })
})

describe('styledResponse', () => {
  test('serves the styled PNG, and 404 with x-picx-missing when it cannot', async () => {
    const { styled } = await setup()
    const ok = await styledResponse('picx://styled/7/paint-a', styled)
    expect(ok?.status).toBe(200)
    expect(ok?.headers.get('content-type')).toBe('image/png')
    const missing = await styledResponse('picx://styled/7/not-there', styled)
    expect(missing?.status).toBe(404)
    expect(missing?.headers.get('x-picx-missing')).toBe('model')
    const ref = await styledResponse('picx://styled/7/own?ref=' + 'f'.repeat(16), styled)
    expect(ref?.headers.get('x-picx-missing')).toBe('ref')
    expect((await styledResponse('picx://styled/../etc/paint-a', styled))?.status).toBe(404)
    expect(await styledResponse('picx://thumb/7', styled)).toBeNull()
  })

  test('an engine failure is a 500 with the reason', async () => {
    const { styled } = await setup()
    ;(styled as unknown as { opts: { engine: { call: () => Promise<never> } } }).opts.engine.call = async () => {
      throw new Error('ValueError: the model could not be loaded')
    }
    const r = await styledResponse('picx://styled/7/paint-a', styled)
    expect(r?.status).toBe(500)
    expect(await r?.text()).toMatch(/could not be loaded/)
  })
})
