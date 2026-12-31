import { describe, expect, test } from 'vitest'
import type { MediaQuery } from '@shared/types'
import { addToAlbum, createAlbum } from '../../src/main/library/albums'
import { addFolder } from '../../src/main/library/folders'
import { countMedia, listMedia, mediaPosition, setStatus, timeline } from '../../src/main/library/media'
import {
  excludeFromPerson, findPeopleOn, listPeople, mergePeople, namePerson, putBackInPerson, setFindPeople, setPersonHidden, showsPerson
} from '../../src/main/library/people'
import { saveHits } from '../../src/main/library/search'
import { getSettings, updateSettings } from '../../src/main/settings'
import { analyzed, insert, memDb } from '../helpers/db'

const TABLES = ['faces', 'face_scans', 'people', 'person_faces', 'person_excluded']

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  const p = Array.from({ length: 9 }, (_, i) => insert(db, folder.id, { name: `p${i}.jpg`, path: `/lib/p${i}.jpg`, takenAt: new Date(2026, 5, 20 - i).getTime() }))
  analyzed(db, ...p)
  setFindPeople(db, true)
  /** A face of `person` in photo `m`; returns the face's id. */
  const face = (person: number | null, m: number, quality = 0.5): number => {
    const { lastInsertRowid } = db
      .prepare("INSERT INTO faces (media_id, content_hash, x, y, w, h, quality, clear, embedding) SELECT id, content_hash, 0.1, 0.1, 0.2, 0.2, ?, 1, x'00' FROM media WHERE id = ?")
      .run(quality, m)
    if (person != null) db.prepare('INSERT INTO person_faces VALUES (?, ?)').run(lastInsertRowid, person)
    return Number(lastInsertRowid)
  }
  const person = (...ms: number[]): number => {
    const id = Number(db.prepare('INSERT INTO people (created_at) VALUES (0)').run().lastInsertRowid)
    for (const m of ms) face(id, m)
    return id
  }
  const anna = person(...p.slice(0, 5))
  const ben = person(...p.slice(3, 9))
  const few = person(p[0], p[1])
  const get = (id: number) => listPeople(db).find((x) => x.id === id)
  const ids = (q: Partial<MediaQuery>): number[] => listMedia(db, { sort: 'taken_desc', ...q }, 0, 50).map((m) => m.id)
  const group = (best: number, ...members: number[]): void => {
    db.prepare('INSERT INTO groups (id, created_at) VALUES (?, 0)').run(best)
    for (const m of [best, ...members]) db.prepare('INSERT INTO group_members (media_id, group_id, rank, best, score) VALUES (?, ?, 1, ?, 1)').run(m, best, m === best ? 1 : 0)
    db.prepare('INSERT INTO group_best (group_id, media_id) VALUES (?, ?)').run(best, best)
  }
  return { db, p, anna, ben, few, face, person, get, ids, group }
}

describe('people', () => {
  test('named first, then by photos; shown at 5 photos or once named; a photo can show several people', () => {
    const { db, p, anna, ben, few, ids } = setup()
    expect(listPeople(db).map((x) => [x.id, x.count])).toEqual([[ben, 6], [anna, 5]])
    namePerson(db, few, ' Cy ')
    expect(listPeople(db).map((x) => [x.id, x.name])).toEqual([[few, 'Cy'], [ben, null], [anna, null]])
    expect(ids({ personId: anna })).toEqual(p.slice(0, 5))
    expect(ids({ personId: ben })).toEqual(p.slice(3, 9))
    namePerson(db, few, '  ')
    expect(listPeople(db).map((x) => x.id)).toEqual([ben, anna])
  })

  test('counts photos, not faces; the card shows the clearest face', () => {
    const { p, anna, face, get } = setup()
    face(anna, p[0])
    const best = face(anna, p[1], 0.99)
    expect(get(anna)).toEqual({ id: anna, name: null, count: 5, removed: 0, faceId: best, hidden: false })
  })

  test('missing and replaced photos don’t count', () => {
    const { db, p, ben, get, ids } = setup()
    setStatus(db, [p[8]], 'missing')
    expect(get(ben)!.count).toBe(5)
    namePerson(db, ben, 'Ben')
    db.prepare("UPDATE media SET content_hash = 'new' WHERE id = ?").run(p[7])
    expect(get(ben)!.count).toBe(4)
    expect(ids({ personId: ben })).toEqual(p.slice(3, 7))
  })

  test('a photo taken out leaves, and comes back with its face', () => {
    const { db, p, anna, ben, get, ids, face } = setup()
    namePerson(db, anna, 'Anna')
    excludeFromPerson(db, anna, [p[4]], false)
    expect(ids({ personId: anna })).toEqual(p.slice(0, 4))
    expect(ids({ personId: ben })).toContain(p[4]) // the other person in it stays
    expect(ids({ removedFromPerson: anna })).toEqual([p[4]])
    expect(get(anna)).toMatchObject({ count: 4, removed: 1 })
    // meanwhile that face was given to somebody else
    const f = (db.prepare('SELECT face_id AS f FROM person_excluded').get() as { f: number }).f
    db.prepare('INSERT INTO person_faces VALUES (?, ?)').run(f, ben)
    putBackInPerson(db, anna, [p[4]])
    expect(ids({ personId: anna })).toEqual(p.slice(0, 5))
    expect(db.prepare('SELECT person_id AS p FROM person_faces WHERE face_id = ?').get(f)).toEqual({ p: anna })
    expect(ids({ removedFromPerson: anna })).toEqual([])
    expect(face(null, p[0])).toBeGreaterThan(0)
  })

  test('grouped: one photo stands for its group, and taking it out takes out the group’s photos of that person', () => {
    const { db, p, anna, ids, group } = setup()
    group(p[8], p[0], p[1]) // the best pick p[8] doesn't show Anna
    expect(ids({ personId: anna, stacks: true })).toEqual([p[2], p[3], p[4], p[8]])
    excludeFromPerson(db, anna, [p[8]], true)
    expect(ids({ personId: anna, stacks: true })).toEqual([p[2], p[3], p[4]])
    expect(ids({ removedFromPerson: anna })).toEqual([p[0], p[1]])
  })

  test('merging moves everything to one person and keeps what the user said', () => {
    const { db, p, anna, ben, few, get, ids } = setup()
    namePerson(db, anna, 'Anna')
    excludeFromPerson(db, anna, [p[8]], false) // not in Anna: nothing happens
    excludeFromPerson(db, anna, [p[0]], false)
    mergePeople(db, few, [anna, ben])
    expect(get(few)).toMatchObject({ name: 'Anna', count: 8, removed: 1 }) // takes the name; what is not Anna stays out
    expect(ids({ personId: few })).toEqual(p.slice(1, 9))
    expect(ids({ removedFromPerson: few })).toEqual([p[0]])
    // the rejected faces no longer count as hers, so they can't attract others
    expect(db.prepare('SELECT count(*) AS n FROM person_faces pf JOIN faces f ON f.id = pf.face_id WHERE f.media_id = ?').get(p[0])).toEqual({ n: 0 })
    expect(get(anna)).toBeUndefined()
    namePerson(db, few, 'Cy')
    const other = setup()
    namePerson(other.db, other.anna, 'Anna')
    namePerson(other.db, other.ben, 'Ben')
    mergePeople(other.db, other.anna, [other.ben, other.anna])
    expect(other.get(other.anna)).toMatchObject({ name: 'Anna', count: 9 })
  })

  test('a photo taken out stays out, whichever way round a later merge goes', () => {
    for (const annaInto of [true, false]) {
      const { db, p, anna, ids, person } = setup()
      namePerson(db, anna, 'Anna')
      excludeFromPerson(db, anna, [p[0]], false)
      const other = person(p[0], p[8]) // where picx put that face next
      if (annaInto) mergePeople(db, anna, [other])
      else mergePeople(db, other, [anna])
      const id = annaInto ? anna : other
      expect(ids({ personId: id })).toEqual([...p.slice(1, 5), p[8]])
      putBackInPerson(db, id, [p[0]])
      expect(ids({ personId: id })).toEqual([...p.slice(0, 5), p[8]])
    }
  })

  test('merging with somebody hidden does not hide everyone', () => {
    const { db, anna, ben, get } = setup()
    setPersonHidden(db, ben, true)
    mergePeople(db, ben, [anna])
    expect(get(ben)!.hidden).toBe(false)
  })

  test('putting back works after the photo was scanned again', () => {
    const { db, p, anna, ids } = setup()
    const vec = (i: number): Uint8Array => {
      const v = new Float32Array(128)
      v[i] = 1
      return new Uint8Array(v.buffer)
    }
    db.prepare('UPDATE faces SET embedding = ?').run(vec(1))
    excludeFromPerson(db, anna, [p[0]], false)
    db.prepare('DELETE FROM faces WHERE media_id = ?').run(p[0]) // the re-scan
    const add = (v: Uint8Array): number =>
      Number(db.prepare("INSERT INTO faces (media_id, content_hash, x, y, w, h, quality, clear, embedding) SELECT id, content_hash, 0, 0, 1, 1, 1, 1, ? FROM media WHERE id = ?").run(v, p[0]).lastInsertRowid)
    add(vec(2))
    const hers = add(vec(1))
    putBackInPerson(db, anna, [p[0]])
    expect(ids({ personId: anna })).toContain(p[0])
    expect(db.prepare('SELECT person_id AS p FROM person_faces WHERE face_id = ?').get(hers)).toEqual({ p: anna })
  })

  test('a person’s photos are looked up photo by photo, not by walking all their faces each time', () => {
    const { db, anna } = setup()
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT id FROM media m WHERE ${showsPerson(anna, 'm')}`).all() as { detail: string }[]
    const text = plan.map((x) => x.detail).join('\n')
    expect(text).toContain('faces_media')
    expect(text).not.toContain('person_faces_person')
  })

  test('hidden people stay listed, marked', () => {
    const { db, ben, get } = setup()
    setPersonHidden(db, ben, true)
    expect(get(ben)!.hidden).toBe(true)
  })

  test('off is the default; only its own switch changes it', () => {
    const db = memDb()
    expect(findPeopleOn(db)).toBe(false)
    updateSettings(db, { findPeople: true })
    expect(getSettings(db).findPeople).toBe(false)
    setFindPeople(db, true)
    expect(getSettings(db).findPeople).toBe(true)
  })

  test('turning off keeps or erases face data; photos and everything else stay', () => {
    const { db, p, anna, ids } = setup()
    namePerson(db, anna, 'Anna')
    excludeFromPerson(db, anna, [p[0]], false)
    db.prepare("INSERT INTO face_scans SELECT id, content_hash, 1 FROM media").run()
    const n = (): number[] => TABLES.map((t) => (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n)
    const before = n()
    setFindPeople(db, false)
    expect(listPeople(db)).toEqual([])
    expect(ids({ text: 'anna' })).toEqual([])
    expect(n()).toEqual(before)
    setFindPeople(db, true)
    expect(listPeople(db)[0].name).toBe('Anna')
    setFindPeople(db, false, true)
    expect(n()).toEqual([0, 0, 0, 0, 0])
    expect(findPeopleOn(db)).toBe(false)
    expect(ids({})).toEqual(p)
    expect((db.prepare('SELECT count(*) AS n FROM analysis').get() as { n: number }).n).toBe(9)
  })
})

describe('searching for a person', () => {
  test('their photos come first, with or without content search; each photo once', () => {
    const { db, p, anna, ids } = setup()
    namePerson(db, anna, 'Anna Lee')
    db.prepare("UPDATE media SET search_text = search_text || ' anna' WHERE id IN (?, ?)").run(p[0], p[8])
    const q: MediaQuery = { sort: 'taken_desc', text: 'anna' }
    expect(ids(q)).toEqual([...p.slice(0, 5), p[8]])
    expect(timeline(db, q)).toEqual([
      { key: `person:${anna}`, label: 'Anna Lee (5)', count: 5 },
      { key: 'name', label: 'Name matches (1)', count: 1 }
    ])
    const c = { ...q, search: saveHits(db, [[p[7], 0.5], [p[1], 0.4]]) }
    expect(ids(c)).toEqual([...p.slice(0, 5), p[8], p[7]])
    expect(timeline(db, c).map((b) => [b.key, b.count])).toEqual([[`person:${anna}`, 5], ['name', 1], ['content', 1]])
    expect([p[4], p[8], p[7], p[6]].map((i) => mediaPosition(db, c, i))).toEqual([4, 5, 6, -1])
    expect(countMedia(db, c)).toBe(7)
    expect(ids({ text: 'LEE' })).toEqual(p.slice(0, 5)) // any word of the name
    expect(ids({ text: 'nna' })).toEqual([p[0], p[8]]) // only from its beginning
  })

  test('people who share a name, hidden people, odd names', () => {
    const { db, p, anna, ben, few, ids } = setup()
    namePerson(db, anna, 'Sam')
    namePerson(db, ben, 'sam')
    namePerson(db, few, '100% 🎂')
    expect(timeline(db, { sort: 'taken_desc', text: 'sam' }).map((b) => b.label)).toEqual(['sam (6)', 'Sam (3)'])
    expect(ids({ text: '100%' })).toEqual([p[0], p[1]])
    expect(ids({ text: '🎂' })).toEqual([p[0], p[1]])
    expect(ids({ text: '%' })).toEqual([])
    setPersonHidden(db, ben, true)
    expect(timeline(db, { sort: 'taken_desc', text: 'sam' }).map((b) => b.label)).toEqual(['Sam (5)'])
  })

  test('an album keeps its own order until content results arrive', () => {
    const { db, p, anna, ids } = setup()
    namePerson(db, anna, 'Anna')
    const al = createAlbum(db, 'x').id
    addToAlbum(db, al, [p[2], p[0], p[8]])
    expect(ids({ sort: 'album', text: 'anna', albumId: al })).toEqual([p[2], p[0]])
  })
})
