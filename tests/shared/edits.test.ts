import { describe, expect, test } from 'vitest'
import {
  DEFAULT_EDITS,
  IDENTITY_CURVE,
  PRESETS,
  curveLut,
  geometryMatrix,
  isIdentity,
  lookOf,
  mirrorEdits,
  flipVEdits,
  normalizeEdits,
  outputSize,
  sameLook,
  straightenInscribedScale,
  turnEdits,
  withLook,
  type EditParams
} from '../../src/shared/edits'

/** Apply a column-major 3×3 matrix to (u, v, 1). */
function map(m: Float32Array, u: number, v: number): [number, number] {
  return [m[0] * u + m[3] * v + m[6], m[1] * u + m[4] * v + m[7]]
}
const close = (a: [number, number], b: [number, number]) => {
  expect(a[0]).toBeCloseTo(b[0], 5)
  expect(a[1]).toBeCloseTo(b[1], 5)
}

describe('normalizeEdits', () => {
  test('clamps ranges, drops unknown keys and repairs bad values', () => {
    const p = normalizeEdits({
      exposure: 9,
      contrast: -500,
      rotate90: 7,
      straighten: 90,
      bogus: 1,
      saturation: 'x',
      flipH: 1
    })
    expect(p.exposure).toBe(3)
    expect(p.contrast).toBe(-100)
    expect(p.rotate90).toBe(3)
    expect(p.straighten).toBe(45)
    expect(p.saturation).toBe(0)
    expect(p.flipH).toBe(true)
    expect('bogus' in p).toBe(false)
  })

  test('crop is clamped inside the frame or dropped when degenerate', () => {
    const c = normalizeEdits({ crop: { x: 0.8, y: -1, w: 0.5, h: 0.5 } }).crop!
    expect([c.x, c.y, c.h]).toEqual([0.8, 0, 0.5])
    expect(c.w).toBeCloseTo(0.2, 9)
    expect(normalizeEdits({ crop: { x: 0, y: 0, w: 0, h: 1 } }).crop).toBeNull()
    expect(normalizeEdits({ crop: 'nope' }).crop).toBeNull()
    expect(normalizeEdits(null)).toEqual(DEFAULT_EDITS)
  })

  test('identity detection', () => {
    expect(isIdentity(DEFAULT_EDITS)).toBe(true)
    expect(isIdentity({ ...DEFAULT_EDITS, preset: 'vivid' })).toBe(true) // a label alone changes nothing
    expect(isIdentity({ ...DEFAULT_EDITS, tint: 1 })).toBe(false)
    expect(isIdentity({ ...DEFAULT_EDITS, crop: { x: 0, y: 0, w: 1, h: 1 } })).toBe(true)
  })

  test('presets only use known keys within range', () => {
    for (const p of Object.values(PRESETS)) expect(normalizeEdits({ ...p })).toMatchObject(p)
    expect(PRESETS.mono.saturation).toBe(-100)
  })
})

describe('geometry', () => {
  test('output size follows quarter turns and crop', () => {
    expect(outputSize(4000, 3000, DEFAULT_EDITS)).toEqual({ w: 4000, h: 3000 })
    expect(outputSize(4000, 3000, { ...DEFAULT_EDITS, rotate90: 1 })).toEqual({ w: 3000, h: 4000 })
    expect(
      outputSize(4000, 3000, { ...DEFAULT_EDITS, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } })
    ).toEqual({ w: 2000, h: 1500 })
  })

  test('identity maps output UV to the same source UV', () => {
    const m = geometryMatrix(400, 300, DEFAULT_EDITS)
    close(map(m, 0, 0), [0, 0])
    close(map(m, 1, 1), [1, 1])
    close(map(m, 0.25, 0.75), [0.25, 0.75])
  })

  test('a clockwise quarter turn puts the source bottom-left at the output top-left', () => {
    const m = geometryMatrix(400, 300, { ...DEFAULT_EDITS, rotate90: 1 })
    close(map(m, 0, 0), [0, 1])
    close(map(m, 1, 0), [0, 0])
    close(map(m, 0.5, 0.5), [0.5, 0.5])
  })

  test('flips mirror the output', () => {
    close(map(geometryMatrix(400, 300, { ...DEFAULT_EDITS, flipH: true }), 0, 0), [1, 0])
    close(map(geometryMatrix(400, 300, { ...DEFAULT_EDITS, flipV: true }), 0, 0), [0, 1])
    close(map(geometryMatrix(400, 300, { ...DEFAULT_EDITS, rotate90: 2 }), 0, 0), [1, 1])
  })

  test('crop selects a sub-rectangle', () => {
    const m = geometryMatrix(400, 300, {
      ...DEFAULT_EDITS,
      crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 }
    })
    close(map(m, 0, 0), [0.5, 0.25])
    close(map(m, 1, 1), [1, 0.75])
  })

  test('straighten zooms just enough that every output corner stays inside the photo', () => {
    const s = straightenInscribedScale(4000, 3000, 10)
    expect(s).toBeGreaterThan(1)
    const m = geometryMatrix(4000, 3000, { ...DEFAULT_EDITS, straighten: 10 })
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1]
    ]) {
      const [x, y] = map(m, u, v)
      expect(x).toBeGreaterThanOrEqual(-1e-6)
      expect(x).toBeLessThanOrEqual(1 + 1e-6)
      expect(y).toBeGreaterThanOrEqual(-1e-6)
      expect(y).toBeLessThanOrEqual(1 + 1e-6)
    }
    close(map(m, 0.5, 0.5), [0.5, 0.5])
    expect(outputSize(4000, 3000, { ...DEFAULT_EDITS, straighten: 10 })).toEqual({
      w: 4000,
      h: 3000
    })
  })
})

describe('turnEdits / mirrorEdits', () => {
  const cases: EditParams[] = []
  for (const rotate90 of [0, 1, 2, 3] as const)
    for (const [flipH, flipV] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true]
    ])
      for (const straighten of [0, 7, -5])
        for (const crop of [null, { x: 0.1, y: 0.2, w: 0.5, h: 0.6 }])
          cases.push({ ...DEFAULT_EDITS, rotate90, flipH, flipV, straighten, crop, exposure: 0.5 })
  const pts: [number, number][] = [
    [0, 0],
    [1, 0],
    [0.3, 0.8],
    [0.5, 0.5],
    [1, 1]
  ]
  const sizes: [number, number][] = [
    [600, 400],
    [300, 900]
  ]

  test('a clockwise turn shows the same picture turned clockwise (crop and straighten kept)', () => {
    for (const [w, h] of sizes)
      for (const p of cases) {
        const a = geometryMatrix(w, h, p)
        const cw = geometryMatrix(w, h, turnEdits(p, 1))
        const ccw = geometryMatrix(w, h, turnEdits(p, -1))
        for (const [u, v] of pts) {
          close(map(cw, u, v), map(a, v, 1 - u))
          close(map(ccw, u, v), map(a, 1 - v, u))
        }
      }
  })

  test('a mirror shows the same picture flipped left-right', () => {
    for (const [w, h] of sizes)
      for (const p of cases) {
        const a = geometryMatrix(w, h, p)
        const m = geometryMatrix(w, h, mirrorEdits(p))
        for (const [u, v] of pts) close(map(m, u, v), map(a, 1 - u, v))
      }
  })

  test('four turns or two mirrors give back the same edits; other settings untouched', () => {
    for (const p of cases) {
      let q = p
      for (let i = 0; i < 4; i++) q = turnEdits(q, 1)
      expect(normalizeEdits(q)).toEqual(normalizeEdits(p))
      expect(normalizeEdits(mirrorEdits(mirrorEdits(p)))).toEqual(normalizeEdits(p))
      expect(turnEdits(p, 1).exposure).toBe(0.5)
    }
  })

  test('the output size swaps on a turn', () => {
    expect(outputSize(600, 400, turnEdits(DEFAULT_EDITS, 1))).toEqual(
      outputSize(400, 600, DEFAULT_EDITS)
    )
  })
})

describe('styles in edits', () => {
  test('normalizeEdits keeps a style, clamps strength, keeps unknown ids', () => {
    expect(normalizeEdits({ style: { id: 'gone-model', strength: 150 } }).style).toEqual({
      id: 'gone-model',
      strength: 100
    })
    expect(
      normalizeEdits({ style: { id: 'fx-oil', strength: 40, ref: 'ab'.repeat(8) } }).style
    ).toEqual({ id: 'fx-oil', strength: 40, ref: 'ab'.repeat(8) })
    expect(normalizeEdits({ style: { id: 'fx-oil', strength: 40, ref: '../x' } }).style).toEqual({
      id: 'fx-oil',
      strength: 40
    })
    expect(normalizeEdits({ style: { id: 'fx-oil' } }).style).toEqual({
      id: 'fx-oil',
      strength: 100
    })
    expect(normalizeEdits({ style: { id: 'BAD ID', strength: 50 } }).style).toBeNull()
    expect(normalizeEdits({}).style).toBeNull()
    expect(DEFAULT_EDITS.style).toBeNull()
  })

  test('a style is not identity', () => {
    expect(isIdentity({ ...DEFAULT_EDITS, style: { id: 'fx-cartoon', strength: 100 } })).toBe(false)
  })

  test("copied looks carry the style; looks without one (Auto, built-in presets) keep the photo's", () => {
    const styled: EditParams = {
      ...DEFAULT_EDITS,
      exposure: 1,
      style: { id: 'fx-cartoon', strength: 60 }
    }
    expect(lookOf(styled).style).toEqual({ id: 'fx-cartoon', strength: 60 })
    expect('style' in lookOf(DEFAULT_EDITS)).toBe(false)
    expect(withLook(DEFAULT_EDITS, lookOf(styled)).style).toEqual({
      id: 'fx-cartoon',
      strength: 60
    })
    expect(withLook(styled, { contrast: 10 }).style).toEqual({ id: 'fx-cartoon', strength: 60 })
    expect(withLook(styled, PRESETS.warm, 'warm').style).toEqual({ id: 'fx-cartoon', strength: 60 })
    expect(sameLook(lookOf(styled), lookOf({ ...styled, style: null }))).toBe(false)
  })
})

describe('project 2 fields', () => {
  test('an edit from before loads as it was', () => {
    const old = {
      exposure: 0.5,
      contrast: 10,
      rotate90: 1,
      spots: [{ x: 0.2, y: 0.3, r: 0.02, sx: 0.25, sy: 0.3 }]
    }
    const p = normalizeEdits(old)
    expect(p.exposure).toBe(0.5)
    expect(p.curves).toEqual({
      rgb: IDENTITY_CURVE,
      r: IDENTITY_CURVE,
      g: IDENTITY_CURVE,
      b: IDENTITY_CURVE
    })
    expect(Object.values(p.hsl).every((v) => v.h === 0 && v.s === 0 && v.l === 0)).toBe(true)
    expect(p.grain).toEqual({ amount: 0, size: 25 })
    expect(p.border).toEqual({ width: 0, color: '#ffffff' })
    expect(p.areas).toEqual([])
    expect(p.stickers).toEqual([])
    expect(isIdentity(normalizeEdits({}))).toBe(true)
  })

  test('normalizes curves, hsl, grain and border', () => {
    const p = normalizeEdits({
      curves: { rgb: [[0.5, 0.7], [1, 1], [0, 0], [2, -1], 'x'], r: 'bad' },
      hsl: { orange: { h: 500, s: -20 }, nope: { h: 1 } },
      grain: { amount: 150, size: -3 },
      border: { width: 99, color: 'red' }
    })
    expect(p.curves.rgb).toEqual([
      [0, 0],
      [0.5, 0.7],
      [1, 1]
    ])
    expect(p.curves.r).toEqual(IDENTITY_CURVE)
    expect(p.hsl.orange).toEqual({ h: 100, s: -20, l: 0 })
    expect('nope' in p.hsl).toBe(false)
    expect(p.grain).toEqual({ amount: 100, size: 0 })
    expect(p.border).toEqual({ width: 20, color: '#ffffff' })
    expect(isIdentity({ ...DEFAULT_EDITS, grain: { amount: 10, size: 25 } })).toBe(false)
    expect(
      isIdentity({
        ...DEFAULT_EDITS,
        curves: {
          ...DEFAULT_EDITS.curves,
          g: [
            [0, 0.1],
            [1, 1]
          ]
        }
      })
    ).toBe(false)
  })

  test('normalizes areas, drawings and stickers', () => {
    const area = {
      id: 'a1',
      name: 'Sky',
      kind: 'gradient',
      gradient: { x1: 0.5, y1: 0, x2: 0.5, y2: 0.4 },
      adjust: { exposure: -1, bogus: 3, contrast: 500 }
    }
    const p = normalizeEdits({
      areas: [
        ...Array.from({ length: 10 }, (_, i) => ({ ...area, id: `a${i}` })),
        { kind: 'nope' }
      ],
      marks: [
        {
          type: 'draw',
          pts: [
            [0.1, 0.1],
            [0.2, 0.3]
          ],
          size: 0.01,
          color: '#000000'
        }
      ],
      stickers: [
        { kind: 'emoji', id: '😀', x: 0.5, y: 0.5, size: 0.2, angle: 30, flip: 1 },
        { kind: 'emoji', id: '' }
      ]
    })
    expect(p.areas).toHaveLength(8)
    expect(p.areas[0]).toMatchObject({
      id: 'a0',
      name: 'Sky',
      kind: 'gradient',
      hidden: false,
      invert: false,
      strokes: { add: [], remove: [] }
    })
    expect(p.areas[0].adjust).toEqual({ exposure: -1, contrast: 100 })
    expect(p.marks[0]).toMatchObject({
      type: 'draw',
      pts: [
        [0.1, 0.1],
        [0.2, 0.3]
      ],
      size: 0.01
    })
    expect(p.stickers).toEqual([
      { kind: 'emoji', id: '😀', x: 0.5, y: 0.5, size: 0.2, angle: 30, flip: true }
    ])
    expect(isIdentity({ ...DEFAULT_EDITS, stickers: p.stickers })).toBe(false)
    expect(isIdentity({ ...DEFAULT_EDITS, areas: p.areas })).toBe(false)
  })

  test('curveLut: identity, and a lifted midpoint', () => {
    const id = curveLut(IDENTITY_CURVE)
    expect(id).toHaveLength(256)
    expect([id[0], id[128], id[255]]).toEqual([0, 128, 255])
    const up = curveLut([
      [0, 0],
      [0.5, 0.7],
      [1, 1]
    ])
    expect(up[128]).toBeGreaterThan(170)
    for (let i = 1; i < 256; i++) expect(up[i]).toBeGreaterThanOrEqual(up[i - 1])
  })

  test('the look carries curves, hsl and grain, never areas, border or stickers', () => {
    const p: EditParams = {
      ...DEFAULT_EDITS,
      curves: {
        ...DEFAULT_EDITS.curves,
        rgb: [
          [0, 0.1],
          [1, 1]
        ]
      },
      hsl: { ...DEFAULT_EDITS.hsl, blue: { h: 0, s: -50, l: 0 } },
      grain: { amount: 30, size: 40 },
      border: { width: 5, color: '#000000' },
      stickers: [{ kind: 'emoji', id: '😀', x: 0.5, y: 0.5, size: 0.2, angle: 0, flip: false }]
    }
    const pasted = withLook(DEFAULT_EDITS, lookOf(p))
    expect(pasted.curves.rgb).toEqual([
      [0, 0.1],
      [1, 1]
    ])
    expect(pasted.hsl.blue.s).toBe(-50)
    expect(pasted.grain).toEqual({ amount: 30, size: 40 })
    expect(pasted.border.width).toBe(0)
    expect(pasted.stickers).toEqual([])
    expect(sameLook(lookOf(p), lookOf(DEFAULT_EDITS))).toBe(false)
    // looks without them (Auto, built-in presets) reset them like other adjustments
    expect(withLook(p, { contrast: 5 }).grain.amount).toBe(0)
  })

  test('turn and mirror leave areas and stickers where they are on the photo', () => {
    const p: EditParams = {
      ...DEFAULT_EDITS,
      areas: normalizeEdits({
        areas: [
          {
            id: 'a',
            name: 'A',
            kind: 'radial',
            radial: { cx: 0.2, cy: 0.3, rx: 0.1, ry: 0.1, angle: 0, feather: 0.5 }
          }
        ]
      }).areas,
      stickers: [{ kind: 'emoji', id: '😀', x: 0.2, y: 0.3, size: 0.2, angle: 0, flip: false }]
    }
    expect(turnEdits(p, 1).areas).toEqual(p.areas)
    expect(mirrorEdits(p).stickers).toEqual(p.stickers)
  })

  test('outputSize with a border', () => {
    const p = {
      ...DEFAULT_EDITS,
      crop: { x: 0, y: 0, w: 0.5, h: 0.5 },
      border: { width: 10, color: '#000000' }
    }
    expect(outputSize(2000, 1000, p)).toEqual({ w: 1200, h: 700 })
  })
})

describe('project 3 fields', () => {
  const ai = (extra: Record<string, unknown> = {}) => ({
    id: 'a1',
    name: 'Subject',
    kind: 'ai',
    ai: { model: 'birefnet-lite', parts: ['subject'] },
    ...extra
  })

  test('an AI area keeps its model and parts; bad parts are dropped', () => {
    const [a] = normalizeEdits({ areas: [ai()] }).areas
    expect(a.kind).toBe('ai')
    expect(a.ai).toEqual({ model: 'birefnet-lite', parts: ['subject'] })
    const [b] = normalizeEdits({
      areas: [ai({ ai: { model: 'm', parts: ['sky', 'Bad Part', 3, 'sky', 'a', 'b', 'c'] } })]
    }).areas
    expect(b.ai!.parts).toEqual(['sky', 'a', 'b', 'c'])
    expect(normalizeEdits({ areas: [ai({ ai: { model: 'm', parts: [] } })] }).areas).toEqual([])
    expect(
      normalizeEdits({ areas: [ai({ ai: { model: '../x', parts: ['sky'] } })] }).areas
    ).toEqual([])
    expect(normalizeEdits({ areas: [ai({ ai: undefined })] }).areas).toEqual([])
  })

  test('recolour, blur and replace are clamped and checked', () => {
    const [a] = normalizeEdits({
      areas: [
        ai({
          color: { hex: '#FF0000', strength: 150 },
          blur: -5,
          replace: { color: 'transparent' }
        })
      ]
    }).areas
    expect(a.color).toEqual({ hex: '#ff0000', strength: 100 })
    expect(a.blur).toBeUndefined()
    expect(a.replace).toEqual({ color: 'transparent' })
    const [b] = normalizeEdits({
      areas: [ai({ color: { hex: 'red', strength: 50 }, blur: 40, replace: { color: '#00ff00' } })]
    }).areas
    expect(b.color).toBeUndefined()
    expect(b.blur).toBe(40)
    expect(b.replace).toEqual({ color: '#00ff00' })
    const [c] = normalizeEdits({ areas: [ai({ replace: { color: 'blue' } })] }).areas
    expect(c.replace).toBeUndefined()
  })

  test('erasures: at most 50, empty ones dropped', () => {
    const stroke = { pts: [[0.5, 0.5]], r: 0.02, amount: 1 }
    const p = normalizeEdits({
      erasures: [
        { id: 'e1', strokes: [stroke] },
        { id: 'e2', strokes: [] },
        { id: 'bad id!', strokes: [stroke] },
        ...Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, strokes: [stroke] }))
      ]
    })
    expect(p.erasures).toHaveLength(50)
    expect(p.erasures[0]).toEqual({
      id: 'e1',
      strokes: [{ pts: [[0.5, 0.5]], r: 0.02, amount: 1 }]
    })
    expect(isIdentity(normalizeEdits({ erasures: [{ id: 'e1', strokes: [stroke] }] }))).toBe(false)
  })

  test('colorize is part of the look; areas and erasures are not', () => {
    const p = normalizeEdits({
      colorize: 140,
      areas: [ai()],
      erasures: [{ id: 'e', strokes: [{ pts: [[0, 0]], r: 0.01, amount: 1 }] }]
    })
    expect(p.colorize).toBe(100)
    expect(normalizeEdits({}).colorize).toBe(0)
    expect(lookOf(p).colorize).toBe(100)
    const q = withLook(DEFAULT_EDITS, lookOf(p))
    expect(q.colorize).toBe(100)
    expect(q.areas).toEqual([])
    expect(q.erasures).toEqual([])
    expect(withLook(p, {}).colorize).toBe(0)
    expect(sameLook(lookOf(p), lookOf(DEFAULT_EDITS))).toBe(false)
    expect(isIdentity(normalizeEdits({ colorize: 30 }))).toBe(false)
  })

  test('an edit from before project 3 loads as it was', () => {
    const p = normalizeEdits({ exposure: 0.3, areas: [{ id: 'g', name: 'Sky', kind: 'gradient' }] })
    expect(p.erasures).toEqual([])
    expect(p.colorize).toBe(0)
    expect(p.areas[0].ai).toBeUndefined()
    expect(p.areas[0].color).toBeUndefined()
  })

  test('tap to select keeps its clicks (at most 6, inside the photo) and its pick', () => {
    const pts = Array.from({ length: 9 }, (_, i) => ({ x: i / 10, y: 1.4, on: i !== 1 }))
    const [a] = normalizeEdits({
      areas: [ai({ ai: { model: 'select-esam', parts: [], points: pts, pick: 2 } })]
    }).areas
    expect(a.ai!.points).toHaveLength(6)
    expect(a.ai!.points![1]).toEqual({ x: 0.1, y: 1, on: false })
    expect(a.ai!.parts).toEqual([])
    expect(a.ai!.pick).toBe(2)
    const [b] = normalizeEdits({
      areas: [ai({ ai: { model: 'm', parts: [], points: [{ x: 0.5, y: 0.5 }], pick: 7 } })]
    }).areas
    expect(b.ai).toEqual({
      model: 'm',
      parts: [],
      points: [{ x: 0.5, y: 0.5, on: true }],
      pick: null
    })
  })

  test('depth areas, replacing with a photo, haze, fix shake and lens blur', () => {
    const p = normalizeEdits({
      haze: -300,
      deblur: 40,
      lensBlur: { amount: 250, focus: -1 },
      areas: [
        { id: 'd', name: 'Far', kind: 'depth', depth: { from: 0.6, to: 2, feather: 0.9 } },
        { id: 'e', name: 'Near', kind: 'depth' },
        ai({ id: 's', replace: { photo: 12 } }),
        ai({ id: 't', replace: { photo: -3 } })
      ]
    })
    expect(p.haze).toBe(-100)
    expect(p.deblur).toBe(40)
    expect(p.lensBlur).toEqual({ amount: 100, focus: 0 })
    expect(p.areas[0].depth).toEqual({ from: 0.6, to: 1, feather: 0.5 })
    expect(p.areas[1].depth).toEqual({ from: 0, to: 1, feather: 0.1 })
    expect(p.areas[2].replace).toEqual({ photo: 12 })
    expect(p.areas[3].replace).toBeUndefined()
    expect(lookOf(p).haze).toBe(-100)
    expect(isIdentity(normalizeEdits({ lensBlur: { amount: 10, focus: 0.5 } }))).toBe(false)
    const old = normalizeEdits({ exposure: 0.2 })
    expect(old.lensBlur).toEqual({ amount: 0, focus: 0 })
    expect([old.haze, old.deblur]).toEqual([0, 0])
  })

  test('restore faces is part of the look; smoothing is an area adjustment from 0 to 100', () => {
    const p = normalizeEdits({
      restore: 170,
      areas: [ai({ adjust: { smooth: 150, exposure: 5, contrast: -500 } }), ai({ id: 'b', adjust: { smooth: -20 } })]
    })
    expect(p.restore).toBe(100)
    expect(lookOf(p).restore).toBe(100)
    expect(p.areas[0].adjust).toEqual({ smooth: 100, exposure: 3, contrast: -100 })
    expect(p.areas[1].adjust).toEqual({ smooth: 0 })
    expect(normalizeEdits({}).restore).toBe(0)
  })
})

describe('flipVEdits', () => {
  test('mirrors top to bottom, and twice is no change', () => {
    const p = { ...DEFAULT_EDITS, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, straighten: 4, perspV: 10, perspH: 5 }
    const f = flipVEdits(p)
    expect(f.flipV).toBe(true)
    expect(f.crop).toEqual({ x: 0.1, y: 0.5, w: 0.5, h: 0.3 })
    expect([f.straighten, f.perspV, f.perspH]).toEqual([-4, -10, 5])
    expect(flipVEdits(f)).toEqual(p)
  })
})
