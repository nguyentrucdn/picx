import { describe, expect, test } from 'vitest'
import { pairFiles } from '../../src/main/scan/pairing'

const MB = 1024 * 1024
const e = (path: string, size = 1000) => ({ path, size, mtimeMs: 1 })

function summary(files: ReturnType<typeof e>[]) {
  const r = pairFiles(files)
  return {
    primaries: r.primaries.map((p) => `${p.path}:${p.kind}`).sort(),
    companions: Object.fromEntries(
      [...r.companions].map(([k, v]) => [k, v.map((c) => `${c.path}:${c.role}`).sort()])
    )
  }
}

describe('pairFiles', () => {
  test('heic + small mov in the same folder become a live photo', () => {
    expect(summary([e('/a/IMG_1.HEIC'), e('/a/img_1.mov', 3 * MB)])).toEqual({
      primaries: ['/a/IMG_1.HEIC:photo'],
      companions: { '/a/IMG_1.HEIC': ['/a/img_1.mov:live_video'] }
    })
  })

  test('jpg + small mov also pairs', () => {
    expect(summary([e('/a/x.jpg'), e('/a/x.MOV', MB)]).companions).toEqual({ '/a/x.jpg': ['/a/x.MOV:live_video'] })
  })

  test('a large mov beside a photo stays a standalone video', () => {
    expect(summary([e('/a/x.heic'), e('/a/x.mov', 50 * MB)])).toEqual({
      primaries: ['/a/x.heic:photo', '/a/x.mov:video'],
      companions: {}
    })
  })

  test('same base name in different folders does not pair', () => {
    expect(summary([e('/a/x.heic'), e('/b/x.mov', MB)]).primaries).toEqual(['/a/x.heic:photo', '/b/x.mov:video'])
  })

  test('raw + photo pairs; orphan raw is dropped', () => {
    expect(summary([e('/a/DSC_1.NEF'), e('/a/DSC_1.JPG'), e('/a/DSC_2.NEF')])).toEqual({
      primaries: ['/a/DSC_1.JPG:photo'],
      companions: { '/a/DSC_1.JPG': ['/a/DSC_1.NEF:raw'] }
    })
  })

  test('aae pairs with its photo, including the IMG_1234O.aae form; orphan aae dropped', () => {
    expect(summary([e('/a/IMG_1234.HEIC'), e('/a/IMG_1234O.AAE'), e('/a/IMG_9.aae')])).toEqual({
      primaries: ['/a/IMG_1234.HEIC:photo'],
      companions: { '/a/IMG_1234.HEIC': ['/a/IMG_1234O.AAE:aae'] }
    })
  })

  test('heic and jpg with the same base name both stay primaries; companions attach to the heic', () => {
    const s = summary([e('/a/x.heic'), e('/a/x.jpg'), e('/a/x.mov', MB)])
    expect(s.primaries).toEqual(['/a/x.heic:photo', '/a/x.jpg:photo'])
    expect(s.companions).toEqual({ '/a/x.heic': ['/a/x.mov:live_video'] })
  })

  test('png + mov does not pair', () => {
    expect(summary([e('/a/x.png'), e('/a/x.mov', MB)]).primaries).toEqual(['/a/x.mov:video', '/a/x.png:photo'])
  })
})
