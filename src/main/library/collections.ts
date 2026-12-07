import type { Collection } from '@shared/types'
import { transaction, type Db } from '../db/db'
import { lookedAt } from './media'

/** A ready-made topic shows once it has this many photos. */
const TOPIC_MIN = 5

export class CollectionExistsError extends Error {
  constructor() {
    super('collection-exists')
    this.name = 'CollectionExistsError'
  }
}

const IN = `FROM collection_items ci JOIN media m ON m.id = ci.media_id AND m.status != 'missing' AND ${lookedAt('m')}
  WHERE ci.collection_id = c.id
    AND NOT EXISTS (SELECT 1 FROM collection_excluded cx WHERE cx.collection_id = c.id AND cx.media_id = ci.media_id)`

/**
 * Collections to show, biggest first, hidden ones included (marked). Topics with too few photos are left out, unless
 * hidden or with photos taken out: those can still be brought back.
 */
export function listCollections(db: Db): Collection[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.kind, c.name, c.hidden, (SELECT count(*) ${IN}) AS count,
         (SELECT count(*) FROM collection_excluded cx JOIN media m ON m.id = cx.media_id AND m.status != 'missing'
            WHERE cx.collection_id = c.id) AS removed,
         (SELECT ci.media_id ${IN} ORDER BY ci.score DESC, ci.media_id LIMIT 1) AS coverId
       FROM collections c ORDER BY count DESC, lower(c.name)`
    )
    .all() as unknown as (Omit<Collection, 'hidden'> & { hidden: number })[]
  return rows
    .filter((c) => c.kind === 'search' || c.count >= TOPIC_MIN || c.hidden || c.removed > 0)
    .map((c) => ({ id: c.id, kind: c.kind, name: c.name, count: c.count, removed: c.removed, coverId: c.coverId, hidden: !!c.hidden }))
}

const sameWords = (s: string): string => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

/** Keep a search as a collection; `embedding` is its words as the engine sees them. Returns the id. */
export function addSavedSearch(db: Db, text: string, name: string, embedding: Buffer): number {
  const words = text.trim()
  if (!words) throw new Error('Search is empty')
  const saved = db.prepare("SELECT query FROM collections WHERE kind = 'search'").all() as { query: string }[]
  if (saved.some((s) => sameWords(s.query) === sameWords(words))) throw new CollectionExistsError()
  const { lastInsertRowid } = db
    .prepare("INSERT INTO collections (kind, name, query, embedding, created_at) VALUES ('search', ?, ?, ?, ?)")
    .run(name.trim() || words, words, embedding, Date.now())
  return Number(lastInsertRowid)
}

export function renameCollection(db: Db, id: number, name: string): void {
  const n = name.trim()
  if (!n) throw new Error('Collection name is empty')
  db.prepare('UPDATE collections SET name = ? WHERE id = ?').run(n, id)
}

export function setCollectionHidden(db: Db, id: number, hidden: boolean): void {
  db.prepare('UPDATE collections SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id)
}

/** Saved searches only (topics can be hidden). Photos are never touched. */
export function deleteCollection(db: Db, id: number): void {
  const { changes } = db.prepare("DELETE FROM collections WHERE id = ? AND kind = 'search'").run(id)
  if (!Number(changes)) throw new Error('Only saved searches can be deleted')
}

/** Take photos out of a collection for good; `wholeGroups`: with every photo of their similar-photo groups. */
export function excludeFromCollection(db: Db, id: number, mediaIds: number[], wholeGroups: boolean): void {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO collection_excluded (collection_id, media_id)
     SELECT c.id, m.id FROM collections c, media m WHERE c.id = ?1 AND (m.id = ?2 OR (?3 AND m.id IN (
       SELECT other.media_id FROM group_members me JOIN group_members other ON other.group_id = me.group_id WHERE me.media_id = ?2)))`
  )
  transaction(db, () => mediaIds.forEach((m) => ins.run(id, m, wholeGroups ? 1 : 0)))
}

export function putBackInCollection(db: Db, id: number, mediaIds: number[]): void {
  const del = db.prepare('DELETE FROM collection_excluded WHERE collection_id = ? AND media_id = ?')
  transaction(db, () => mediaIds.forEach((m) => del.run(id, m)))
}
