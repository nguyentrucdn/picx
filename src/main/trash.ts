import type { TrashLogEntry, TrashResult } from '@shared/types'
import type { Db } from './db/db'
import { forChunks, getById } from './library/media'
import { markTrashed } from './phone/records'

/**
 * Move media (and their companion files) to the OS trash via the injected `trashItem`
 * (shell.trashItem in the app). Never deletes files directly. An item whose files cannot all be
 * trashed is reported in `failed` and kept in the library.
 */
export async function trashMedia(
  db: Db,
  ids: number[],
  trashItem: (path: string) => Promise<void>
): Promise<TrashResult> {
  const result: TrashResult = { trashed: [], failed: [] }
  for (const id of ids) {
    const m = getById(db, id)
    if (!m) continue
    const companions = (
      db.prepare('SELECT path FROM companions WHERE media_id = ? ORDER BY path').all(id) as { path: string }[]
    ).map((c) => c.path)
    try {
      for (const p of [...companions, m.path]) await trashItem(p)
    } catch (err) {
      result.failed.push({ id, path: m.path, error: err instanceof Error ? err.message : String(err) })
      continue
    }
    db.prepare('INSERT INTO trash_log (path, companion_paths, trashed_at) VALUES (?, ?, ?)').run(
      m.path,
      JSON.stringify(companions),
      Date.now()
    )
    markTrashed(db, id) // a photo copied from a phone is now offered for removal from the phone
    db.prepare('DELETE FROM media WHERE id = ?').run(id)
    result.trashed.push(id)
  }
  return result
}

export function listTrashLog(db: Db, limit = 1000): TrashLogEntry[] {
  return (
    db
      .prepare('SELECT id, path, companion_paths, trashed_at FROM trash_log ORDER BY trashed_at DESC, id DESC LIMIT ?')
      .all(limit) as { id: number; path: string; companion_paths: string; trashed_at: number }[]
  ).map((r) => ({ id: r.id, path: r.path, companionPaths: JSON.parse(r.companion_paths), trashedAt: r.trashed_at }))
}

/** Linked files that would go to the trash with these items, by kind (one query per 500 ids). */
export function trashSummary(db: Db, ids: number[]): { live: number; raw: number; original: number; other: number } {
  const s = { live: 0, raw: 0, original: 0, other: 0 }
  forChunks(ids, (chunk, ph) => {
    for (const r of db.prepare(`SELECT role, count(*) AS n FROM companions WHERE media_id IN (${ph}) GROUP BY role`).all(...chunk) as {
      role: string
      n: number
    }[]) {
      if (r.role === 'live_video') s.live += r.n
      else if (r.role === 'raw') s.raw += r.n
      else if (r.role === 'original') s.original += r.n
      else s.other += r.n
    }
  })
  return s
}
