import { describe, expect, test } from 'vitest'
import { withTimeout } from '../../src/main/util/timeout'

describe('withTimeout', () => {
  test('returns the fallback when the promise never settles', async () => {
    const never = new Promise<string>(() => {})
    let timedOut = false
    const r = await withTimeout(never, 50, 'fallback', () => (timedOut = true))
    expect(r).toBe('fallback')
    expect(timedOut).toBe(true)
  })

  test('returns the value when it settles in time; rejections become the fallback', async () => {
    expect(await withTimeout(Promise.resolve('ok'), 1000, 'fallback')).toBe('ok')
    expect(await withTimeout(Promise.reject(new Error('boom')), 1000, 'fallback')).toBe('fallback')
  })
})
