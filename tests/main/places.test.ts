import { existsSync } from 'fs'
import { join } from 'path'
import { describe, expect, test } from 'vitest'
import { addFolder } from '../../src/main/library/folders'
import { getDetail, listMedia, timeline } from '../../src/main/library/media'
import { Places, namePlaces } from '../../src/main/places'
import { insert, memDb } from '../helpers/db'

const LIST = [
  'C\tVN\tVietnam',
  'C\tJP\tJapan',
  'A\tVN.48\tQuang Nam',
  'A\tVN.78\tDa Nang',
  'A\tJP.40\tTokyo',
  '15.8794\t108.3350\tHoi An\tVN\t48\t5',
  '16.0678\t108.2208\tĐà Nẵng\tVN\t78\t7',
  '35.6895\t139.6917\tTokyo\tJP\t40\t8',
  '35.6950\t139.7000\tShinjuku 3\tJP\t40\t4',
  ''
].join('\n')

describe('Places', () => {
  const p = Places.fromText(LIST)

  test('the nearest town names a place, with its region and country', () => {
    expect(p.nameAt(15.88, 108.33)).toBe('Hoi An, Quang Nam, Vietnam')
    expect(p.nameAt(16.05, 108.2)).toBe('Đà Nẵng, Da Nang, Vietnam')
    // the region has the town's name: said once; the city wins over a part of it, a little nearer
    expect(p.nameAt(35.692, 139.696)).toBe('Tokyo, Japan')
    expect(p.nameAt(35.695, 139.7)).toBe('Shinjuku 3, Tokyo, Japan') // right there: the part it is in
  })

  test('far from towns: only the country; far from everything: nothing', () => {
    expect(p.nameAt(15.2, 108.9)).toBe('Vietnam') // about 100 km from Hoi An
    expect(p.nameAt(0, -30)).toBeNull()
    expect(p.nameAt(NaN, 0)).toBeNull()
  })

  test('the bundled list loads and knows a few places', () => {
    const file = join(__dirname, '../../resources/places/places.tsv.gz')
    expect(existsSync(file)).toBe(true)
    const all = Places.fromFile(file)
    expect(all.nameAt(15.8794, 108.335)).toContain('Vietnam')
    expect(all.nameAt(48.8566, 2.3522)).toMatch(/^Paris, .*France$/)
    expect(all.nameAt(40.7128, -74.006)).toContain('United States')
  })
})

describe('search by place and by words in photos', () => {
  const setup = (): {
    db: ReturnType<typeof memDb>
    hoian: number
    danang: number
    sign: number
  } => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const hoian = insert(db, folder.id, {
      name: 'a.jpg',
      path: '/lib/a.jpg',
      lat: 15.88,
      lon: 108.33,
      takenAt: 3
    })
    const danang = insert(db, folder.id, {
      name: 'b.jpg',
      path: '/lib/b.jpg',
      lat: 16.05,
      lon: 108.2,
      takenAt: 2
    })
    const sign = insert(db, folder.id, {
      name: 'c.jpg',
      path: '/lib/c.jpg',
      takenAt: 1,
      contentHash: 'c1'
    })
    expect(namePlaces(db, Places.fromText(LIST))).toBe(2)
    db.prepare(
      "INSERT INTO photo_text (media_id, content_hash, text, read_at) VALUES (?, 'c1', ?, 0)"
    ).run(sign, 'jenny lake trail\nboat dock 2.4 mi')
    return { db, hoian, danang, sign }
  }
  const ids = (db: ReturnType<typeof memDb>, text: string): number[] =>
    listMedia(db, { sort: 'taken_desc', text }, 0, 50).map((m) => m.id)

  test('a town, region or country finds the photos taken there, accents ignored', () => {
    const { db, hoian, danang } = setup()
    expect(ids(db, 'Hoi An')).toEqual([hoian])
    expect(ids(db, 'vietnam')).toEqual([hoian, danang])
    expect(ids(db, 'Đà Nẵng')).toEqual([danang])
    expect(ids(db, 'da nang')).toEqual([danang])
    expect(ids(db, 'quang')).toEqual([hoian]) // the start of any word of the name
    expect(ids(db, 'nan')).toEqual([danang])
    expect(ids(db, 'ietnam')).toEqual([]) // not the middle of one
    expect(getDetail(db, hoian)!.place).toBe('Hoi An, Quang Nam, Vietnam')
    expect(timeline(db, { sort: 'taken_desc', text: 'Vietnam' })).toEqual([
      { key: 'place', label: 'Taken in “Vietnam” (2)', count: 2 }
    ])
  })

  test('words read in a photo find it, from the start of a word, while the photo is unchanged', () => {
    const { db, sign } = setup()
    expect(ids(db, 'lake trail')).toEqual([sign])
    expect(ids(db, 'DOCK')).toEqual([sign])
    expect(ids(db, 'ake')).toEqual([])
    expect(timeline(db, { sort: 'taken_desc', text: 'boat' })).toEqual([
      { key: 'words', label: 'Text in photo (1)', count: 1 }
    ])
    db.prepare("UPDATE media SET content_hash = 'c2' WHERE id = ?").run(sign) // the photo changed: read again later
    expect(ids(db, 'lake')).toEqual([])
  })

  test('name matches come first, then places, then words; names alone stay by month', () => {
    const { db, hoian, sign } = setup()
    db.prepare("UPDATE photo_text SET text = 'welcome to hoi an' WHERE media_id = ?").run(sign)
    const named = insert(db, (db.prepare('SELECT id FROM folders').get() as { id: number }).id, {
      name: 'hoi an market.jpg',
      path: '/lib/hoi an market.jpg',
      takenAt: 0
    })
    expect(ids(db, 'hoi an')).toEqual([named, hoian, sign])
    expect(timeline(db, { sort: 'taken_desc', text: 'hoi an' }).map((b) => b.key)).toEqual([
      'name',
      'place',
      'words'
    ])
    expect(timeline(db, { sort: 'taken_desc', text: 'market' })[0].key).toMatch(/^\d{4}-\d{2}$/)
  })

  test('a photo moved somewhere else is named again', () => {
    const { db, hoian } = setup()
    const folder = (db.prepare('SELECT id FROM folders').get() as { id: number }).id
    insert(db, folder, { name: 'a.jpg', path: '/lib/a.jpg', lat: 35.7, lon: 139.7, takenAt: 3 })
    expect(namePlaces(db, Places.fromText(LIST))).toBe(1)
    expect(getDetail(db, hoian)!.place).toBe('Tokyo, Japan')
  })
})
