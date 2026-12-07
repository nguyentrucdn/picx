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

  describe('iPhone edited pairs', () => {
    test('edited + original JPG become one photo: the edit, with the original and both AAE files linked', () => {
      expect(
        summary([e('/a/IMG_4139.JPG'), e('/a/IMG_E4139.JPG'), e('/a/IMG_4139.AAE'), e('/a/IMG_O4139.AAE')])
      ).toEqual({
        primaries: ['/a/IMG_E4139.JPG:photo'],
        companions: { '/a/IMG_E4139.JPG': ['/a/IMG_4139.AAE:aae', '/a/IMG_4139.JPG:original', '/a/IMG_O4139.AAE:aae'] }
      })
    })

    test('HEIC Live Photos: both halves and both live videos belong to the edit', () => {
      expect(
        summary([e('/a/IMG_0007.HEIC'), e('/a/IMG_0007.MOV', 3 * MB), e('/a/IMG_E0007.HEIC'), e('/a/IMG_E0007.MOV', 3 * MB), e('/a/IMG_O0007.AAE')])
      ).toEqual({
        primaries: ['/a/IMG_E0007.HEIC:photo'],
        companions: {
          '/a/IMG_E0007.HEIC': ['/a/IMG_0007.HEIC:original', '/a/IMG_0007.MOV:live_video', '/a/IMG_E0007.MOV:live_video', '/a/IMG_O0007.AAE:aae']
        }
      })
    })

    test('an unedited photo keeps its AAE files, including the IMG_O form', () => {
      expect(summary([e('/a/IMG_4140.JPG'), e('/a/IMG_O4140.AAE')])).toEqual({
        primaries: ['/a/IMG_4140.JPG:photo'],
        companions: { '/a/IMG_4140.JPG': ['/a/IMG_O4140.AAE:aae'] }
      })
    })

    test('a large video with the same number stays its own video', () => {
      expect(summary([e('/a/IMG_E0008.JPG'), e('/a/IMG_0008.JPG'), e('/a/IMG_0008.AAE'), e('/a/IMG_0008.MOV', 50 * MB)]).primaries).toEqual([
        '/a/IMG_0008.MOV:video',
        '/a/IMG_E0008.JPG:photo'
      ])
    })

    test('without the iPhone edit file, or with different capture times, same-numbered photos stay separate', () => {
      // e.g. a Canon IMG_4139.JPG beside a phone's IMG_E4139.JPG
      expect(summary([e('/a/IMG_4139.JPG'), e('/a/IMG_E4139.JPG')]).primaries).toEqual(['/a/IMG_4139.JPG:photo', '/a/IMG_E4139.JPG:photo'])
      const at = (path: string, mtimeMs: number) => ({ path, size: 1000, mtimeMs })
      expect(
        summary([at('/a/IMG_4139.JPG', 1_000_000), at('/a/IMG_E4139.JPG', 9_000_000), at('/a/IMG_4139.AAE', 1_000_000)]).primaries
      ).toEqual(['/a/IMG_4139.JPG:photo', '/a/IMG_E4139.JPG:photo'])
    })

    test('photos saved from apps (four letters + number) pair the same way', () => {
      expect(summary([e('/a/JIPV3282.JPG'), e('/a/JIPVE3282.JPG'), e('/a/JIPV3282.AAE'), e('/a/JIPVO3282.AAE'), e('/a/IMG_3282.JPG')])).toEqual({
        primaries: ['/a/IMG_3282.JPG:photo', '/a/JIPVE3282.JPG:photo'],
        companions: { '/a/JIPVE3282.JPG': ['/a/JIPV3282.AAE:aae', '/a/JIPV3282.JPG:original', '/a/JIPVO3282.AAE:aae'] }
      })
    })

    test('other cameras and the same number in another folder are not merged', () => {
      expect(summary([e('/a/DSC_4139.JPG'), e('/a/DSCE4139.JPG'), e('/a/IMG_4139.JPG'), e('/b/IMG_E4139.JPG')]).primaries).toEqual([
        '/a/DSCE4139.JPG:photo',
        '/a/DSC_4139.JPG:photo',
        '/a/IMG_4139.JPG:photo',
        '/b/IMG_E4139.JPG:photo'
      ])
    })
  })
})
