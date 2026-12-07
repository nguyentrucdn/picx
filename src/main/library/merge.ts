import type { Db } from '../db/db'

/**
 * Hand a photo's user data to another photo before the first one stops being a photo in its own right (an iPhone
 * original that becomes a linked file of its edited render). Nothing the user set is dropped silently: rating —
 * higher wins; pick wins; reject only if both are rejected; albums, and collections and people it was taken out of — union; review decision and picx edits — moved
 * only if the target has none; similarity constraints — moved (never pairing the target with itself).
 * The caller deletes `fromId` afterwards.
 */
export function mergeUserData(db: Db, fromId: number, toId: number): void {
  const get = (id: number) => db.prepare('SELECT rating, flag FROM media WHERE id = ?').get(id) as { rating: number; flag: string } | undefined
  const a = get(fromId)
  const b = get(toId)
  if (!a || !b) return
  const flag = a.flag === 'pick' || b.flag === 'pick' ? 'pick' : a.flag === 'reject' && b.flag === 'reject' ? 'reject' : 'none'
  db.prepare('UPDATE media SET rating = ?, flag = ? WHERE id = ?').run(Math.max(a.rating, b.rating), flag, toId)

  db.prepare(
    `INSERT OR IGNORE INTO album_items (album_id, media_id, position)
     SELECT album_id, ?, position FROM album_items WHERE media_id = ?`
  ).run(toId, fromId)
  db.prepare(
    'INSERT OR IGNORE INTO collection_excluded (collection_id, media_id) SELECT collection_id, ? FROM collection_excluded WHERE media_id = ?'
  ).run(toId, fromId)
  db.prepare('INSERT OR IGNORE INTO person_excluded (person_id, media_id) SELECT person_id, ? FROM person_excluded WHERE media_id = ?').run(toId, fromId)
  for (const table of ['review_decisions', 'edits'])
    db.prepare(`UPDATE OR IGNORE ${table} SET media_id = ? WHERE media_id = ?`).run(toId, fromId)

  const cons = db.prepare('SELECT media_a, media_b, kind FROM group_constraints WHERE media_a = ? OR media_b = ?').all(fromId, fromId) as {
    media_a: number
    media_b: number
    kind: string
  }[]
  const ins = db.prepare('INSERT OR IGNORE INTO group_constraints (media_a, media_b, kind) VALUES (?, ?, ?)')
  for (const c of cons) {
    const other = c.media_a === fromId ? c.media_b : c.media_a
    if (other !== toId) ins.run(Math.min(other, toId), Math.max(other, toId), c.kind)
  }
}
