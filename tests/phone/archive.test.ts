import { join } from 'path'
import { describe, expect, test } from 'vitest'
import { existsSync } from 'fs'
import { writeFile } from 'fs/promises'
import { freeName, groupAssets, isPhonePhoto, monthFolder, partPath, removeOwnPart } from '../../src/main/phone/archive'
import { tmpDir } from '../fixtures/make'

const f = (folder: string, name: string, size = 100, captured = 1000) => ({ folder, name, size, captured })

describe('archive layout', () => {
  test('month folder is the local capture month', () => {
    expect(monthFolder(new Date(2026, 10, 30, 23, 59).getTime())).toBe('2026-11')
    expect(monthFolder(new Date(2027, 0, 1, 0, 1).getTime())).toBe('2027-01')
  })

  test('a file being copied has a hidden temporary name next to its final name', () => {
    expect(partPath(join('/a', '2026-11', 'IMG_1.JPG'))).toBe(join('/a', '2026-11', '.IMG_1.JPG.picx-part'))
  })

  test('a name already taken by another file gets " (2)", " (3)" before the extension', () => {
    const taken = new Set(['IMG_1.JPG', 'IMG_1 (2).JPG', 'README'])
    expect(freeName('IMG_1.JPG', (n) => taken.has(n))).toBe('IMG_1 (3).JPG')
    expect(freeName('IMG_9.JPG', (n) => taken.has(n))).toBe('IMG_9.JPG')
    expect(freeName('README', (n) => taken.has(n))).toBe('README (2)')
  })
})

describe('removeOwnPart', () => {
  test('removes picx’s own half-copied file, and refuses anything else', async () => {
    const dir = await tmpDir()
    const part = partPath(join(dir, 'IMG_1.JPG'))
    const photo = join(dir, 'IMG_1.JPG')
    const lookalike = join(dir, 'IMG_1.JPG.picx-part')
    for (const p of [part, photo, lookalike]) await writeFile(p, 'x')
    await removeOwnPart(part)
    expect(existsSync(part)).toBe(false)
    await expect(removeOwnPart(photo)).rejects.toThrow(/not a picx part file/)
    await expect(removeOwnPart(lookalike)).rejects.toThrow(/not a picx part file/)
    expect(existsSync(photo) && existsSync(lookalike)).toBe(true)
    await removeOwnPart(part) // already gone: fine
  })
})

describe('groupAssets', () => {
  test('all files of one iPhone photo are one asset; the edit is its main file; the earliest capture time counts', () => {
    const files = [
      f('202311_a', 'IMG_4139.JPG', 4840936, 2000),
      f('202311_a', 'IMG_E4139.JPG', 2069254, 2500),
      f('202311_a', 'IMG_4139.AAE', 900, 2000),
      f('202311_a', 'IMG_O4139.AAE', 800, 2000),
      f('202311_a', 'IMG_4140.JPG', 10, 3000)
    ]
    const g = groupAssets(files)
    expect(g.map((a) => [a.folder, a.asset, a.primary.name, a.files.length, a.captured, a.total])).toEqual([
      ['202311_a', '4139', 'IMG_E4139.JPG', 4, 2000, 4840936 + 2069254 + 900 + 800],
      ['202311_a', '4140', 'IMG_4140.JPG', 1, 3000, 10]
    ])
  })

  test('the same number in another phone folder is another asset; other names are their own asset', () => {
    const g = groupAssets([f('a', 'IMG_0001.JPG'), f('b', 'IMG_0001.JPG'), f('a', 'photo.png'), f('a', 'photo.jpg')])
    expect(g.map((a) => `${a.folder}/${a.asset}`).sort()).toEqual(['a/0001', 'a/photo.jpg', 'a/photo.png', 'b/0001'])
  })

  test('photos saved from apps group by their letters and number', () => {
    const g = groupAssets(['JIPV3282.JPG', 'JIPVE3282.JPG', 'JIPV3282.AAE', 'IMG_3282.JPG'].map((n) => f('a', n)))
    expect(g.map((a) => [a.primary.name, a.files.length])).toEqual([
      ['JIPVE3282.JPG', 3],
      ['IMG_3282.JPG', 1]
    ])
  })

  test('on Android every file is its own photo: names with the same number are unrelated', () => {
    const g = groupAssets([f('DCIM/Camera', 'IMG_0001.jpg'), f('DCIM/Camera', 'IMG_E0001.jpg'), f('DCIM/Camera', 'IMG_0001.mp4')], 'android')
    expect(g.map((a) => [a.asset, a.files.length])).toEqual([
      ['IMG_0001.jpg', 1],
      ['IMG_E0001.jpg', 1],
      ['IMG_0001.mp4', 1]
    ])
  })

  test('Android: hidden files (thumbnails, the phone’s own trash) and other files are not photos', () => {
    const yes = [f('DCIM/Camera', 'IMG_20241005_101930.jpg'), f('Pictures/Office Lens', 'a b.jpg'), f('DCIM/Camera', 'VID_1.mp4'), f('DCIM/Camera', 'x.dng')]
    const no = [
      f('DCIM/Camera', '.trashed-1798551190-IMG_20231118_090730.jpg'),
      f('Pictures/.thumbnails', '1000000555.jpg'),
      f('DCIM/Camera/.inflight/x', 'a.jpg'),
      f('DCIM/Camera', '.nomedia'),
      f('DCIM/Camera', 'notes.txt')
    ]
    expect([...yes, ...no].filter(isPhonePhoto)).toEqual(yes)
  })

  test('without a photo, the video is the main file; AAE files never are', () => {
    expect(groupAssets([f('a', 'IMG_0002.MOV'), f('a', 'IMG_0002.AAE')])[0].primary.name).toBe('IMG_0002.MOV')
  })
})
