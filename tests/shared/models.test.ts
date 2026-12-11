import { describe, expect, test } from 'vitest'
import {
  BUILTIN_STYLES,
  isBuiltinStyle,
  parseCatalog,
  partsOf,
  recipeSupported
} from '../../src/shared/models'

const recipe = {
  layout: 'nhwc',
  range: '-1..1',
  channels: 'rgb',
  multiple: 32,
  fixed: null,
  maxSide: 1536
}
const entry = {
  id: 'anime-hayao-v3',
  group: 'Anime films',
  name: 'Anime: Hayao',
  use: 'style',
  url: 'https://example.com/a.onnx',
  bytes: 4012345,
  sha256: 'a'.repeat(64),
  licence: 'Non-commercial',
  licenceUrl: 'https://example.com/l',
  sourceUrl: 'https://example.com/s',
  sample: 'anime-hayao-v3.jpg',
  recipe
}
const good = { version: 1, models: [entry] }

describe('catalog', () => {
  test('parseCatalog accepts a good catalog and rejects bad ones', () => {
    expect(parseCatalog(good)?.models[0].id).toBe('anime-hayao-v3')
    expect(parseCatalog({ ...good, models: [{ ...entry, sha256: 'xyz' }] })).toBeNull()
    expect(parseCatalog({ ...good, models: [entry, entry] })).toBeNull()
    expect(parseCatalog({ ...good, models: [{ ...entry, url: 'http://x/a.onnx' }] })).toBeNull()
    expect(parseCatalog({ ...good, models: [{ ...entry, id: 'Bad Id' }] })).toBeNull()
    expect(parseCatalog({ ...good, models: [{ ...entry, bytes: 0 }] })).toBeNull()
    expect(parseCatalog({ ...good, version: 2 })).toBeNull()
    expect(parseCatalog('<html>')).toBeNull()
    expect(parseCatalog(null)).toBeNull()
  })

  test('an entry with an unknown recipe parses but is not supported', () => {
    const c = parseCatalog({
      ...good,
      models: [{ ...entry, recipe: { ...recipe, layout: 'nwhc' } }]
    })!
    expect(c).not.toBeNull()
    expect(recipeSupported(c.models[0].recipe)).toBe(false)
    expect(recipeSupported(recipe)).toBe(true)
    expect(
      recipeSupported({
        ...recipe,
        styleImage: { size: 256 },
        outRange: '0..255',
        fixed: [512, 512]
      })
    ).toBe(true)
  })

  test('recipes with settings this picx does not know are not supported; the newer settings are', () => {
    expect(recipeSupported({ ...recipe, colourSpace: 'lab' })).toBe(false)
    expect(recipeSupported({ ...recipe, batch: false, norm: 'imagenet', invert: true })).toBe(true)
    expect(recipeSupported({ ...recipe, batch: 'no' })).toBe(false)
    expect(recipeSupported({ ...recipe, norm: 'other' })).toBe(false)
  })

  test('keeps the optional updated date and note', () => {
    const c = parseCatalog({
      ...good,
      updated: '2026-12-10',
      models: [{ ...entry, note: 'Best on faces' }]
    })!
    expect(c.updated).toBe('2026-12-10')
    expect(c.models[0].note).toBe('Best on faces')
  })

  test('the new kinds of model parse; a kind from a newer picx is skipped, not fatal', () => {
    const c = parseCatalog({
      ...good,
      models: [
        { ...entry, id: 'sel', use: 'select' },
        { ...entry, id: 'dep', use: 'depth' },
        { ...entry, id: 'shake', use: 'deblur' },
        { ...entry, id: 'later', use: 'teleport' }
      ]
    })!
    expect(c.models.map((m) => m.use)).toEqual(['select', 'depth', 'deblur'])
    expect(recipeSupported({ ...recipe, norm: 'center' })).toBe(true)
    expect(recipeSupported({ ...recipe, norm: 'half' })).toBe(false)
    expect(recipeSupported({ ...recipe, faces: true })).toBe(true)
    expect(recipeSupported({ ...recipe, faces: 'yes' })).toBe(false)
  })

  test('built-in styles', () => {
    expect(BUILTIN_STYLES.map((s) => s.name)).toEqual([
      'Cartoon',
      'Sketch',
      'Oil paint',
      'Comic dots',
      'Pixel art'
    ])
    expect(isBuiltinStyle('fx-oil')).toBe(true)
    expect(isBuiltinStyle('anime-hayao-v3')).toBe(false)
  })
})

describe('AI tool models', () => {
  test('a recipe with output and scale is supported; unknown output values are not', () => {
    for (const output of ['image', 'classes', 'alpha', 'ab'])
      expect(recipeSupported({ ...recipe, output })).toBe(true)
    expect(recipeSupported({ ...recipe, output: 'depth' })).toBe(false)
    expect(recipeSupported({ ...recipe, scale: 4 })).toBe(true)
    expect(recipeSupported({ ...recipe, scale: 2 })).toBe(true)
    expect(recipeSupported({ ...recipe, scale: 3 })).toBe(false)
    expect(recipeSupported({ ...recipe, output: 'alpha', sigmoid: true })).toBe(true)
    expect(recipeSupported({ ...recipe, sigmoid: 'yes' })).toBe(false)
  })

  test('parts are read only for mask models', () => {
    const parts = [
      { id: 'sky', name: 'Sky', classes: [2] },
      { id: 'bad id', name: 'X', classes: [1] },
      { id: 'water', name: 'Water', classes: [21, 26, 60] },
      { id: 'none', name: 'None', classes: [] }
    ]
    const c = parseCatalog({
      ...good,
      models: [
        { ...entry, use: 'mask', parts },
        { ...entry, id: 'lama', use: 'erase', parts }
      ]
    })!
    expect(partsOf(c.models[0]).map((p) => p.id)).toEqual(['sky', 'water'])
    expect(partsOf(c.models[1])).toEqual([])
    expect(partsOf(entry as never)).toEqual([])
  })
})

describe('the shipped catalog', () => {
  test('parses, every recipe is supported, and every model has its sample picture', async () => {
    const { readFileSync, existsSync } = await import('fs')
    const { join } = await import('path')
    const root = join(__dirname, '../../models')
    const c = parseCatalog(JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8')))
    expect(c).not.toBeNull()
    expect(c!.models.length).toBeGreaterThan(10)
    for (const m of c!.models) {
      expect(recipeSupported(m.recipe), m.id).toBe(true)
      expect(existsSync(join(root, 'samples', m.sample)), m.sample).toBe(true)
      expect(m.sha256).not.toMatch(/^0+$/)
    }
  })
})
