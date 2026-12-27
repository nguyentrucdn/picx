import { normalizeEdits, type EditParams } from '@shared/edits'
import type { BulkUndoEntry, BulkUndoRun } from '@shared/types'
import { transaction, type Db } from '../db/db'

/** Keep this run as the one to undo (replacing any other); an empty run changes nothing. */
export function recordBulkRun(db: Db, label: string, entries: BulkUndoEntry[]): void {
  if (!Array.isArray(entries) || !entries.length) return
  const at = Date.now()
  const name = String(label).slice(0, 80)
  transaction(db, () => {
    db.prepare('DELETE FROM bulk_undo').run()
    const put = db.prepare(
      'INSERT OR REPLACE INTO bulk_undo (media_id, params, version_after, label, made_at) VALUES (?, ?, ?, ?, ?)'
    )
    for (const e of entries) {
      if (!Number.isInteger(e?.mediaId) || !Number.isInteger(e?.versionAfter)) continue
      put.run(e.mediaId, e.params ? JSON.stringify(e.params) : null, e.versionAfter, name, at)
    }
  })
}

/** The run to undo, or null. */
export function getBulkRun(db: Db): BulkUndoRun | null {
  const rows = db
    .prepare('SELECT media_id, params, version_after, label, made_at FROM bulk_undo ORDER BY rowid')
    .all() as { media_id: number; params: string | null; version_after: number; label: string; made_at: number }[]
  if (!rows.length) return null
  const params = (s: string | null): EditParams | null => {
    if (s == null) return null
    try {
      return normalizeEdits(JSON.parse(s))
    } catch {
      return null
    }
  }
  return {
    label: rows[0].label,
    madeAt: rows[0].made_at,
    entries: rows.map((r) => ({ mediaId: r.media_id, params: params(r.params), versionAfter: r.version_after }))
  }
}

export function clearBulkRun(db: Db): void {
  db.prepare('DELETE FROM bulk_undo').run()
}
