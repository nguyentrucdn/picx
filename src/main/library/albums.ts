import type { Album } from '@shared/types'
import { transaction, type Db } from '../db/db'
import { forChunks } from './media'

export class AlbumExistsError extends Error {
  constructor() {
    super('album-exists')
    this.name = 'AlbumExistsError'
  }
}

function cleanName(db: Db, name: string, exceptId?: number): string {
  const n = name.trim()
  if (!n) throw new Error('Album name is empty')
  const clash = db
    .prepare('SELECT id FROM albums WHERE lower(name) = lower(?) AND id != ?')
    .get(n, exceptId ?? -1)
  if (clash) throw new AlbumExistsError()
  return n
}

export function listAlbums(db: Db): Album[] {
  return db
    .prepare(
      `SELECT a.id, a.name,
         (SELECT count(*) FROM album_items ai JOIN media m ON m.id = ai.media_id
            WHERE ai.album_id = a.id AND m.status != 'missing') AS count,
         (SELECT ai.media_id FROM album_items ai JOIN media m ON m.id = ai.media_id
            WHERE ai.album_id = a.id AND m.status != 'missing' ORDER BY ai.position LIMIT 1) AS coverId
       FROM albums a ORDER BY lower(a.name)`
    )
    .all() as unknown as Album[]
}

export function createAlbum(db: Db, name: string): Album {
  const n = cleanName(db, name)
  const { lastInsertRowid } = db.prepare('INSERT INTO albums (name, created_at) VALUES (?, ?)').run(n, Date.now())
  return { id: Number(lastInsertRowid), name: n, count: 0, coverId: null }
}

export function renameAlbum(db: Db, id: number, name: string): void {
  db.prepare('UPDATE albums SET name = ? WHERE id = ?').run(cleanName(db, name, id), id)
}

export function deleteAlbum(db: Db, id: number): void {
  db.prepare('DELETE FROM albums WHERE id = ?').run(id)
}

export function addToAlbum(db: Db, albumId: number, ids: number[]): void {
  transaction(db, () => {
    const { p } = db.prepare('SELECT coalesce(max(position), 0) AS p FROM album_items WHERE album_id = ?').get(albumId) as { p: number }
    let pos = p
    const ins = db.prepare('INSERT OR IGNORE INTO album_items (album_id, media_id, position) VALUES (?, ?, ?)')
    for (const id of ids) {
      if (Number(ins.run(albumId, id, pos + 1).changes) > 0) pos++
    }
  })
}

export function removeFromAlbum(db: Db, albumId: number, ids: number[]): void {
  forChunks(ids, (c, ph) => db.prepare(`DELETE FROM album_items WHERE album_id = ? AND media_id IN (${ph})`).run(albumId, ...c))
}
