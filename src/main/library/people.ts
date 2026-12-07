import type { Person } from '@shared/types'
import { transaction, type Db } from '../db/db'

/** A person nobody has named shows once they are in this many photos. */
const SHOW_MIN = 5
const SEARCH_MAX = 3

/** Whether the user turned People on. */
export function findPeopleOn(db: Db): boolean {
  const r = db.prepare("SELECT value FROM settings WHERE key = 'find_people'").get() as { value: string } | undefined
  return r?.value === '1'
}

/** Turn People on or off; `erase` (when turning off) also removes every face, name and correction. Photos stay. */
export function setFindPeople(db: Db, on: boolean, erase = false): void {
  const wipe = !on && erase
  if (wipe) db.exec('PRAGMA secure_delete = ON') // overwrite, not just unlink
  try {
    transaction(db, () => {
      // The switch first, in the same transaction: the engine checks it before every write.
      db.prepare("INSERT INTO settings (key, value) VALUES ('find_people', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(on ? '1' : '0')
      if (wipe) for (const t of ['person_excluded', 'person_faces', 'people', 'faces', 'face_scans']) db.exec(`DELETE FROM ${t}`)
    })
  } finally {
    if (wipe) db.exec('PRAGMA secure_delete = OFF')
  }
  if (wipe) flushErased(db)
}

/** Overwrite the old face data on disk too; a busy engine can be in the way for a moment. */
function flushErased(db: Db, tries = 20): void {
  try {
    const r = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number }
    if (!r.busy) return
  } catch {
    return // closed meanwhile
  }
  if (tries > 0) setTimeout(() => flushErased(db, tries - 1), 1000).unref()
}

/** SQL: the photo `alias` shows this person (and the user didn't say otherwise). */
export const showsPerson = (id: number, alias: string): string => {
  const p = Math.trunc(Number(id))
  // CROSS JOIN keeps this order: the photo's few faces, never all the person's faces for every photo.
  return `EXISTS (SELECT 1 FROM faces fa CROSS JOIN person_faces pf ON pf.face_id = fa.id
      WHERE +pf.person_id = ${p} AND fa.media_id = ${alias}.id AND fa.content_hash = ${alias}.content_hash)
    AND NOT EXISTS (SELECT 1 FROM person_excluded px WHERE px.person_id = ${p} AND px.media_id = ${alias}.id)`
}

const FACES = `FROM person_faces pf JOIN faces fa ON fa.id = pf.face_id
  JOIN media m ON m.id = fa.media_id AND m.content_hash = fa.content_hash AND m.status != 'missing'
  WHERE pf.person_id = p.id AND NOT EXISTS (SELECT 1 FROM person_excluded px WHERE px.person_id = p.id AND px.media_id = m.id)`

/** People to show, named first, then by photos; hidden ones included (marked). Empty while People is off. */
export function listPeople(db: Db): Person[] {
  if (!findPeopleOn(db)) return []
  const rows = db
    .prepare(
      `SELECT p.id, p.name, p.hidden, (SELECT count(DISTINCT fa.media_id) ${FACES}) AS count,
         (SELECT count(*) FROM person_excluded px JOIN media m ON m.id = px.media_id AND m.status != 'missing' WHERE px.person_id = p.id) AS removed,
         (SELECT fa.id ${FACES} ORDER BY fa.quality DESC, fa.id LIMIT 1) AS faceId
       FROM people p ORDER BY p.name IS NULL, count DESC, p.id`
    )
    .all() as unknown as (Omit<Person, 'hidden'> & { hidden: number })[]
  return rows
    .filter((p) => p.name != null || p.count >= SHOW_MIN || p.hidden || p.removed > 0)
    .map((p) => ({ id: p.id, name: p.name, count: p.count, removed: p.removed, faceId: p.faceId, hidden: !!p.hidden }))
}

const norm = (s: string): string => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

/** Visible people with a name, or a word of it, beginning with this text; most photos first. */
export function peopleNamed(db: Db, text: string): { id: number; name: string }[] {
  const t = norm(text)
  if (!t || !findPeopleOn(db)) return []
  const rows = db
    .prepare(
      `SELECT p.id, p.name, (SELECT count(DISTINCT fa.media_id) ${FACES}) AS n FROM people p
       WHERE p.name IS NOT NULL AND NOT p.hidden ORDER BY n DESC, p.id`
    )
    .all() as { id: number; name: string }[]
  return rows
    .filter((p) => norm(p.name).split(' ').some((_, i, words) => words.slice(i).join(' ').startsWith(t)))
    .slice(0, SEARCH_MAX)
}

/** An empty name takes the name away. */
export function namePerson(db: Db, id: number, name: string): void {
  db.prepare('UPDATE people SET name = ? WHERE id = ?').run(name.trim() || null, id)
}

export function setPersonHidden(db: Db, id: number, hidden: boolean): void {
  db.prepare('UPDATE people SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id)
}

/** They are all one person: `into`, who keeps their name or takes the first one's that has one. */
export function mergePeople(db: Db, into: number, from: number[]): void {
  transaction(db, () => {
    if (!db.prepare('SELECT 1 FROM people WHERE id = ?').get(into)) return
    for (const id of from) {
      if (id === into) continue
      db.prepare(
        `UPDATE people SET name = coalesce(name, (SELECT name FROM people WHERE id = ?1)),
           hidden = min(hidden, coalesce((SELECT hidden FROM people WHERE id = ?1), hidden)) WHERE id = ?2`
      ).run(id, into)
      // Photos taken out of any of them stay out of the result.
      db.prepare(
        'INSERT OR IGNORE INTO person_excluded (person_id, media_id, face_id) SELECT ?, media_id, face_id FROM person_excluded WHERE person_id = ?'
      ).run(into, id)
      db.prepare('UPDATE person_faces SET person_id = ? WHERE person_id = ?').run(into, id)
      db.prepare('DELETE FROM people WHERE id = ?').run(id)
    }
    db.prepare(
      `DELETE FROM person_faces WHERE person_id = ?1 AND face_id IN
         (SELECT fa.id FROM faces fa JOIN person_excluded px ON px.media_id = fa.media_id AND px.person_id = ?1)`
    ).run(into)
  })
}

const vector = (b: Uint8Array): Float32Array => new Float32Array(new Uint8Array(b).buffer)

/** The face in a photo most like this person's clearest ones. */
function likestFace(db: Db, id: number, mediaId: number): number | null {
  const hers = db
    .prepare('SELECT fa.embedding AS e FROM person_faces pf JOIN faces fa ON fa.id = pf.face_id WHERE pf.person_id = ? ORDER BY fa.quality DESC LIMIT 20')
    .all(id) as { e: Uint8Array }[]
  const vecs = hers.map((h) => vector(h.e))
  const there = db
    .prepare('SELECT fa.id, fa.embedding AS e FROM faces fa JOIN media m ON m.id = fa.media_id AND m.content_hash = fa.content_hash WHERE fa.media_id = ?')
    .all(mediaId) as { id: number; e: Uint8Array }[]
  const scored = there.map((f) => {
    const v = vector(f.e)
    return { id: f.id, s: Math.max(-2, ...vecs.map((h) => h.reduce((sum, x, i) => sum + x * v[i], 0))) }
  })
  return scored.sort((a, b) => b.s - a.s)[0]?.id ?? null
}

/** "Not this person": for good. `wholeGroups`: also in the photos' groups of similar photos. */
export function excludeFromPerson(db: Db, id: number, mediaIds: number[], wholeGroups: boolean): void {
  const face = db.prepare(
    'SELECT pf.face_id AS f FROM person_faces pf JOIN faces fa ON fa.id = pf.face_id WHERE pf.person_id = ? AND fa.media_id = ? ORDER BY fa.quality DESC'
  )
  const others = db.prepare('SELECT o.media_id AS m FROM group_members me JOIN group_members o ON o.group_id = me.group_id WHERE me.media_id = ?')
  const out = db.prepare('INSERT OR REPLACE INTO person_excluded (person_id, media_id, face_id) VALUES (?, ?, ?)')
  const drop = db.prepare('DELETE FROM person_faces WHERE person_id = ? AND face_id IN (SELECT id FROM faces WHERE media_id = ?)')
  transaction(db, () => {
    const all = new Set(mediaIds)
    if (wholeGroups) for (const m of mediaIds) for (const o of others.all(m) as { m: number }[]) all.add(o.m)
    for (const m of all) {
      const f = face.get(id, m) as { f: number } | undefined
      if (!f) continue // this photo isn't in that person
      out.run(id, m, f.f)
      drop.run(id, m)
    }
  })
}

export function putBackInPerson(db: Db, id: number, mediaIds: number[]): void {
  transaction(db, () => {
    for (const m of mediaIds) {
      const x = db.prepare('SELECT face_id AS f FROM person_excluded WHERE person_id = ? AND media_id = ?').get(id, m) as { f: number | null } | undefined
      if (!x) continue
      db.prepare('DELETE FROM person_excluded WHERE person_id = ? AND media_id = ?').run(id, m)
      const f = x.f ?? likestFace(db, id, m) // scanned again since
      if (f != null) db.prepare('INSERT OR REPLACE INTO person_faces (face_id, person_id) VALUES (?, ?)').run(f, id)
    }
  })
}
