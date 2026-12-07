import { isIdentity, normalizeEdits, type EditParams } from '@shared/edits'
import { transaction, type Db } from '../db/db'

export function getEdits(db: Db, id: number): { params: EditParams; version: number } | null {
  const r = db.prepare('SELECT params, version FROM edits WHERE media_id = ?').get(id) as
    | { params: string; version: number }
    | undefined
  if (!r) return null
  let raw: unknown = null
  try {
    raw = JSON.parse(r.params)
  } catch {
    // corrupt row: treat as defaults
  }
  return { params: normalizeEdits(raw), version: r.version }
}

/**
 * Store edits for a photo; returns the new version (0 when the edits are an identity and were removed).
 * Versions come from a global sequence so a revert followed by a new edit never reuses a cache key.
 */
export function saveEdits(db: Db, id: number, params: unknown): number {
  const p = normalizeEdits(params)
  return transaction(db, () => {
    if (isIdentity(p)) {
      db.prepare('DELETE FROM edits WHERE media_id = ?').run(id)
      return 0
    }
    const { last } = db.prepare('UPDATE edit_version_seq SET last = last + 1 WHERE id = 1 RETURNING last').get() as {
      last: number
    }
    db.prepare(
      `INSERT INTO edits (media_id, params, version, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(media_id) DO UPDATE SET params = excluded.params, version = excluded.version, updated_at = excluded.updated_at`
    ).run(id, JSON.stringify(p), last, Date.now())
    return last
  })
}

export function revertEdits(db: Db, id: number): void {
  db.prepare('DELETE FROM edits WHERE media_id = ?').run(id)
}
