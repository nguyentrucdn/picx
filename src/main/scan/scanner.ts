import { stat } from 'fs/promises'
import { basename, sep } from 'path'
import type { Folder } from '@shared/types'
import { transaction, type Db } from '../db/db'
import { setFolderOnline } from '../library/folders'
import {
  findRelinkCandidate, listByFolder, relinkMedia, replaceCompanions, setStatus, upsertMedia, type MediaRow,
  type StoredMedia
} from '../library/media'
import { contentHash } from './hash'
import { readPhotoMeta } from './metadata'
import { mergeUserData } from '../library/merge'
import { pairFiles, type Companion, type Primary } from './pairing'
import { walk, type WalkEntry } from './walk'

export const SCAN_BATCH = 500

export interface ScanProgress {
  seen: number
  added: number
  updated: number
}

export interface ScanOptions {
  onProgress?(p: ScanProgress): void
  signal?: AbortSignal
  probeVideo?(path: string): Promise<{ width: number; height: number; durationMs: number } | null>
}

export interface ScanResult {
  added: number[]
  updated: number[]
  relinked: number[]
  missing: number[]
}

const yieldToLoop = (): Promise<void> => new Promise((r) => setImmediate(r))

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory()
  } catch {
    return false
  }
}

async function buildRow(folderId: number, p: Primary, hash: string, opts: ScanOptions): Promise<MediaRow> {
  const base: MediaRow = {
    folderId,
    path: p.path,
    name: basename(p.path),
    kind: p.kind,
    size: p.size,
    mtimeMs: p.mtimeMs,
    contentHash: hash,
    width: null,
    height: null,
    orientation: null,
    takenAt: p.mtimeMs,
    cameraMake: null,
    cameraModel: null,
    lat: null,
    lon: null,
    durationMs: null
  }
  if (p.kind === 'photo') {
    const m = await readPhotoMeta(p.path, p.mtimeMs)
    return {
      ...base,
      takenAt: m.takenAt,
      width: m.width ?? null,
      height: m.height ?? null,
      orientation: m.orientation ?? null,
      cameraMake: m.cameraMake ?? null,
      cameraModel: m.cameraModel ?? null,
      lat: m.lat ?? null,
      lon: m.lon ?? null
    }
  }
  const v = opts.probeVideo ? await opts.probeVideo(p.path).catch(() => null) : null
  return v ? { ...base, width: v.width, height: v.height, durationMs: v.durationMs } : base
}

type Op =
  | { type: 'keep'; id: number; reonline: boolean }
  | { type: 'upsert'; row: MediaRow; isNew: boolean }
  | { type: 'relink'; id: number; entry: WalkEntry }

/** Reconcile one library folder with what is on disk. */
export async function scanFolder(db: Db, folder: Folder, opts: ScanOptions = {}): Promise<ScanResult> {
  const result: ScanResult = { added: [], updated: [], relinked: [], missing: [] }
  const existing = listByFolder(db, folder.id)

  if (!(await isDir(folder.path))) {
    setFolderOnline(db, folder.id, false)
    setStatus(db, existing.filter((m) => m.status === 'ok').map((m) => m.id), 'offline')
    return result
  }
  const entries: WalkEntry[] = []
  const unreadable: string[] = []
  for await (const e of walk(folder.path, { signal: opts.signal, onUnreadable: (d) => unreadable.push(d) })) entries.push(e)
  if (unreadable.includes(folder.path)) {
    // Root exists but can't be listed (permissions, failing drive): treat like unplugged.
    setFolderOnline(db, folder.id, false)
    setStatus(db, existing.filter((m) => m.status === 'ok').map((m) => m.id), 'offline')
    return result
  }
  setFolderOnline(db, folder.id, true)
  const underUnreadable = (p: string): boolean => unreadable.some((d) => p.startsWith(d + sep))
  const { primaries, companions } = pairFiles(entries)

  const byPath = new Map<string, StoredMedia>(existing.map((m) => [m.path, m]))
  const seen = new Set(primaries.map((p) => p.path))
  // Photos that are now the linked original of an iPhone edit: their user data moves to the edit, then the row goes.
  const becameOriginal = new Map<string, StoredMedia>()
  for (const comps of companions.values())
    for (const c of comps) {
      const prev = c.role === 'original' ? byPath.get(c.path) : undefined
      if (prev) becameOriginal.set(c.path, prev)
    }

  // Mark vanished files missing first, so renames within this scan can relink to them.
  const gone = existing.filter(
    (m) => !seen.has(m.path) && !becameOriginal.has(m.path) && m.status !== 'missing' && !underUnreadable(m.path)
  )
  setStatus(db, gone.map((m) => m.id), 'missing')
  result.missing = gone.map((m) => m.id)

  const progress: ScanProgress = { seen: 0, added: 0, updated: 0 }
  for (let i = 0; i < primaries.length; i += SCAN_BATCH) {
    if (opts.signal?.aborted) break
    const batch = primaries.slice(i, i + SCAN_BATCH)
    const ops: { p: Primary; op: Op }[] = []
    for (const p of batch) {
      const prev = byPath.get(p.path)
      if (prev && prev.size === p.size && prev.mtimeMs === p.mtimeMs && prev.status !== 'missing') {
        ops.push({ p, op: { type: 'keep', id: prev.id, reonline: prev.status === 'offline' } })
        continue
      }
      let hash: string
      try {
        hash = await contentHash(p.path, p.size)
      } catch {
        continue // vanished or unreadable; next scan will retry
      }
      if (!prev) {
        const cand = findRelinkCandidate(db, hash, p.size)
        if (cand) {
          ops.push({ p, op: { type: 'relink', id: cand.id, entry: p } })
          continue
        }
      }
      ops.push({ p, op: { type: 'upsert', row: await buildRow(folder.id, p, hash, opts), isNew: !prev } })
    }

    transaction(db, () => {
      for (const { p, op } of ops) {
        let id: number
        if (op.type === 'keep') {
          id = op.id
          if (op.reonline) setStatus(db, [id], 'ok')
        } else if (op.type === 'relink') {
          id = op.id
          relinkMedia(db, id, { folderId: folder.id, path: p.path, name: basename(p.path), mtimeMs: p.mtimeMs })
          result.relinked.push(id)
          result.missing = result.missing.filter((m) => m !== id)
        } else {
          id = upsertMedia(db, op.row)
          ;(op.isNew ? result.added : result.updated).push(id)
        }
        const comps: Companion[] = companions.get(p.path) ?? []
        for (const c of comps) {
          const prev = becameOriginal.get(c.path)
          if (prev && prev.id !== id) {
            mergeUserData(db, prev.id, id)
            db.prepare('DELETE FROM media WHERE id = ?').run(prev.id)
          }
        }
        replaceCompanions(db, id, comps.map((c) => ({ path: c.path, role: c.role, size: c.size, mtimeMs: c.mtimeMs })))
      }
    })

    progress.seen += batch.length
    progress.added = result.added.length
    progress.updated = result.updated.length
    opts.onProgress?.({ ...progress })
    await yieldToLoop()
  }
  return result
}
