import { openDb, type Db } from '../../src/main/db/db'
import { upsertMedia, type MediaRow } from '../../src/main/library/media'

export function memDb(): Db {
  return openDb(':memory:')
}

let n = 0
export function mediaRow(folderId: number, over: Partial<MediaRow> = {}): MediaRow {
  n++
  return {
    folderId,
    path: `/lib/f${n}.jpg`,
    name: `f${n}.jpg`,
    kind: 'photo',
    size: 1000 + n,
    mtimeMs: 1_700_000_000_000,
    contentHash: `hash${n}`,
    width: 400,
    height: 300,
    orientation: 1,
    takenAt: new Date(2026, 11, 1).getTime(),
    cameraMake: null,
    cameraModel: null,
    lat: null,
    lon: null,
    durationMs: null,
    ...over
  }
}

export function insert(db: Db, folderId: number, over: Partial<MediaRow> = {}): number {
  return upsertMedia(db, mediaRow(folderId, over))
}

/** Pretend the engine analyzed these photos as they are now. */
export function analyzed(db: Db, ...ids: number[]): void {
  for (const id of ids)
    db.prepare(
      "INSERT OR REPLACE INTO analysis (media_id, content_hash, model_version, status, analyzed_at) SELECT id, content_hash, 1, 'ok', 0 FROM media WHERE id = ?"
    ).run(id)
}
