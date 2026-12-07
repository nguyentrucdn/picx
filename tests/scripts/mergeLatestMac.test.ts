import { describe, expect, test } from 'vitest'
import { mergeLatestMac } from '../../scripts/merge-latest-mac.mjs'

const arm = `version: 0.2.0
files:
  - url: picx-0.2.0-arm64-mac.zip
    sha512: AAA
    size: 10
  - url: picx-0.2.0-arm64.dmg
    sha512: BBB
    size: 11
path: picx-0.2.0-arm64-mac.zip
sha512: AAA
releaseDate: '2026-12-06T10:00:00.000Z'
`
const x64 = `version: 0.2.0
files:
  - url: picx-0.2.0-mac.zip
    sha512: CCC
    size: 12
  - url: picx-0.2.0.dmg
    sha512: DDD
    size: 13
path: picx-0.2.0-mac.zip
sha512: CCC
releaseDate: '2026-12-06T11:00:00.000Z'
`

describe('mergeLatestMac', () => {
  test('one update file listing both architectures', () => {
    const m = mergeLatestMac([arm, x64]) as { version: string; files: { url: string }[]; path: string }
    expect(m.version).toBe('0.2.0')
    expect(m.files.map((f) => f.url)).toEqual([
      'picx-0.2.0-arm64-mac.zip',
      'picx-0.2.0-arm64.dmg',
      'picx-0.2.0-mac.zip',
      'picx-0.2.0.dmg'
    ])
    expect(m.path).toBe('picx-0.2.0-mac.zip') // legacy field: the x64 zip
  })
  test('refuses different versions', () => {
    expect(() => mergeLatestMac([arm, x64.replace(/0\.2\.0/g, '0.3.0')])).toThrow(/version/)
  })
})
