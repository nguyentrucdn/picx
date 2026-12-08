import { dirname } from 'path'
import type { Db } from './db/db'
import { directoryFiles, findInLibrary } from './quick'
import { pairFiles } from './scan/pairing'
import { trashMedia } from './trash'

/** Files that go to the trash with this one (a Live Photo's clip, a RAW file …), as when deleting in the library. */
export async function linkedFiles(db: Db, path: string): Promise<string[]> {
  const id = findInLibrary(db, path)
  if (id != null)
    return (db.prepare('SELECT path FROM companions WHERE media_id = ? ORDER BY path').all(id) as { path: string }[]).map((c) => c.path)
  return (pairFiles(await directoryFiles(dirname(path))).companions.get(path) ?? []).map((c) => c.path).sort()
}

/** Move a file and its linked files to the trash; throws when the system refuses. */
export async function trashQuick(db: Db, path: string, linked: string[], trashItem: (path: string) => Promise<void>): Promise<void> {
  const id = findInLibrary(db, path)
  if (id != null) {
    const { failed } = await trashMedia(db, [id], trashItem)
    if (failed.length) throw new Error(failed[0].error)
    return
  }
  for (const p of [...linked, path]) await trashItem(p)
  db.prepare('INSERT INTO trash_log (path, companion_paths, trashed_at) VALUES (?, ?, ?)').run(path, JSON.stringify(linked), Date.now())
}
