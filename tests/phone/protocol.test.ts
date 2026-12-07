import { execFileSync } from 'child_process'
import { existsSync } from 'fs'
import { resolve } from 'path'
import { expect, test } from 'vitest'

const HELPER = resolve(__dirname, '../../native/phone-mac/dist/picx-phone')

// The real helper speaks the same protocol as the fake one the other tests use (src/main/phone/protocol.ts).
test.skipIf(process.platform !== 'darwin' || !existsSync(HELPER))('the macOS helper’s events have the protocol’s shape', () => {
  const lines = execFileSync(HELPER, ['--self-test'], { encoding: 'utf8' }).trim().split('\n').map((l) => JSON.parse(l))
  expect(lines[0]).toEqual({ event: 'device', key: expect.any(String), name: expect.any(String), kind: 'iphone', state: 'ready' })
  expect(lines[1]).toEqual({
    event: 'catalog',
    key: lines[0].key,
    files: [{ folder: expect.any(String), name: expect.any(String), size: expect.any(Number), captured: expect.any(Number) }]
  })
})
