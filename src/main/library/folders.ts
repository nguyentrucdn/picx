import nodePath from 'path'
import type { Folder } from '@shared/types'
import { transaction, type Db } from '../db/db'

export class FolderOverlapError extends Error {
  constructor(public reason: 'already-included') {
    super(reason)
    this.name = 'FolderOverlapError'
  }
}

type PathMod = typeof nodePath.posix

const caseInsensitive = (mod: PathMod): boolean =>
  mod === nodePath.win32 || (mod === nodePath && (process.platform === 'win32' || process.platform === 'darwin'))

/** Absolute path without a trailing separator, except for roots like '/' or 'E:\\'. */
export function normalizeFolderPath(p: string, mod: PathMod = nodePath): string {
  const r = mod.resolve(p)
  if (r === mod.parse(r).root) return r
  return r.endsWith(mod.sep) ? r.slice(0, -1) : r
}

/** True when `child` equals `parent` or lies inside it. */
export function isWithin(parent: string, child: string, mod: PathMod = nodePath): boolean {
  const ci = caseInsensitive(mod)
  const a = ci ? parent.toLowerCase() : parent
  const b = ci ? child.toLowerCase() : child
  return b === a || b.startsWith(a.endsWith(mod.sep) ? a : a + mod.sep)
}

interface FolderRow {
  id: number
  path: string
  online: number
}

const toFolder = (r: FolderRow): Folder => ({ id: r.id, path: r.path, online: r.online === 1 })

export function listFolders(db: Db): Folder[] {
  return (db.prepare('SELECT id, path, online FROM folders ORDER BY path').all() as unknown as FolderRow[]).map(toFolder)
}

export function getFolder(db: Db, id: number): Folder | null {
  const r = db.prepare('SELECT id, path, online FROM folders WHERE id = ?').get(id) as FolderRow | undefined
  return r ? toFolder(r) : null
}

export function addFolder(db: Db, rawPath: string): { folder: Folder; absorbed: number[] } {
  const path = normalizeFolderPath(rawPath)
  const existing = listFolders(db)
  if (existing.some((f) => isWithin(f.path, path))) throw new FolderOverlapError('already-included')
  const children = existing.filter((f) => isWithin(path, f.path))
  return transaction(db, () => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO folders (path, added_at, online) VALUES (?, ?, 1)')
      .run(path, Date.now())
    const id = Number(lastInsertRowid)
    for (const c of children) {
      db.prepare('UPDATE media SET folder_id = ? WHERE folder_id = ?').run(id, c.id)
      db.prepare('DELETE FROM folders WHERE id = ?').run(c.id)
    }
    return { folder: { id, path, online: true }, absorbed: children.map((c) => c.id) }
  })
}

export function removeFolder(db: Db, id: number): void {
  db.prepare('DELETE FROM folders WHERE id = ?').run(id)
}

export function setFolderOnline(db: Db, id: number, online: boolean): void {
  db.prepare('UPDATE folders SET online = ? WHERE id = ?').run(online ? 1 : 0, id)
}

/** Whether `dir` is the library folder `root` or a directory inside it (no "..", no look-alike siblings). */
export function libraryDirAllowed(root: string, dir: string): boolean {
  if (!dir) return false
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  const base = root.endsWith(sep) ? root : root + sep
  const d = dir.endsWith(sep) ? dir : dir + sep
  if (!d.startsWith(base)) return false
  return !d.slice(base.length).split(sep).some((part) => part === '..' || part === '.')
}
