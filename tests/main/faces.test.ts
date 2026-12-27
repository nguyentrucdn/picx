import { describe, expect, test } from 'vitest'
import { findFaces } from '../../src/main/faces'

const face = {
  box: [0.3, 0.2, 0.2, 0.3],
  points: [
    [0.35, 0.3],
    [0.45, 0.3],
    [0.4, 0.35],
    [0.36, 0.4],
    [0.44, 0.4]
  ]
}

describe('findFaces', () => {
  test('asks the engine about the photo of a library item or clip', async () => {
    const calls: unknown[] = []
    const deps = {
      engine: {
        call: async (m: string, p: Record<string, unknown>) => (
          calls.push([m, p]),
          { faces: [face] }
        )
      },
      source: async (t: string) => `/photos/${t}.jpg`
    }
    expect(await findFaces('12', deps)).toEqual([face])
    expect(calls).toEqual([['faces', { photo: '/photos/12.jpg' }]])
    expect(await findFaces('clip-0123456789abcdef', deps)).toHaveLength(1)
  })

  test('bad targets, missing photos, engine errors and odd answers give no faces', async () => {
    const ok = { engine: { call: async () => ({ faces: [face] }) }, source: async () => '/p.jpg' }
    expect(await findFaces('../etc', ok)).toEqual([])
    expect(await findFaces('1', { ...ok, source: async () => null })).toEqual([])
    expect(
      await findFaces('1', {
        ...ok,
        engine: { call: async () => Promise.reject(new Error('no models')) }
      })
    ).toEqual([])
    const odd = {
      faces: [
        { box: [0, 0, 1] },
        {
          box: [0, 0, 1, 1],
          points: [
            [2, -1],
            [0.5, 0.5],
            [0, 0],
            [0, 0],
            [0, 0]
          ]
        },
        'x'
      ]
    }
    const got = await findFaces('1', { ...ok, engine: { call: async () => odd } })
    expect(got).toEqual([
      {
        box: [0, 0, 1, 1],
        points: [
          [1, 0],
          [0.5, 0.5],
          [0, 0],
          [0, 0],
          [0, 0]
        ]
      }
    ])
    const many = { faces: Array.from({ length: 12 }, () => face) }
    expect(await findFaces('1', { ...ok, engine: { call: async () => many } })).toHaveLength(8)
  })

  test('strict: an engine error or a missing photo is an error, not "no faces"', async () => {
    const ok = { engine: { call: async () => ({ faces: [] }) }, source: async () => '/p.jpg' }
    expect(await findFaces('1', ok, true)).toEqual([])
    await expect(
      findFaces(
        '1',
        { ...ok, engine: { call: async () => Promise.reject(new Error('engine exited')) } },
        true
      )
    ).rejects.toThrow()
    await expect(findFaces('1', { ...ok, source: async () => null }, true)).rejects.toThrow()
  })
})
