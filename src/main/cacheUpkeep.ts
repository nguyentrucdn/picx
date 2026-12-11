import { readdir, rm, stat } from 'fs/promises'
import { basename, join, sep } from 'path'
import type { Db } from './db/db'
import { normalizeEdits } from '@shared/edits'
import { createHash } from 'crypto'
import { pointsSpec, strokesHash } from './models/aiTools'

const TEMP_GRACE_MS = 60 * 60_000 // a temp file younger than this may be a write in flight

async function* files(dir: string): AsyncGenerator<string> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* files(p)
    else if (e.isFile()) yield p
  }
}

const cacheRoot = (userData: string): string => join(userData, 'cache')

/** Total size of the derived-image cache. */
export async function cacheUsage(userData: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0
  let n = 0
  for await (const f of files(cacheRoot(userData))) {
    const s = await stat(f).catch(() => null)
    if (!s) continue
    bytes += s.size
    n++
  }
  return { bytes, files: n }
}

/**
 * Remove cache files no library item uses: thumbs/previews/full-res copies whose content hash no
 * media row has (any status — offline media keep theirs), edited derivatives that are not the
 * current edit version of the current content, and stale temp files. Only touches `<userData>/cache`.
 * Files written during the cleanup are never removed.
 */
export async function cleanCache(
  db: Db,
  userData: string
): Promise<{ removed: number; freedBytes: number }> {
  // Every derivative is written after its media/edits row exists, so a file older than this moment
  // whose key isn't in the database read below is a true orphan. Anything newer may belong to a photo
  // being imported or an edit being saved right now: keep it (2 s margin for coarse file-system clocks).
  const cutoff = Date.now() - 2000
  const hashes = new Set(
    (db.prepare('SELECT DISTINCT content_hash AS h FROM media').all() as { h: string }[]).map(
      (r) => r.h
    )
  )
  const edited = new Set(
    (
      db
        .prepare(
          'SELECT m.content_hash AS h, e.version AS v FROM edits e JOIN media m ON m.id = e.media_id'
        )
        .all() as {
        h: string
        v: number
      }[]
    ).map((r) => `${r.h}-e${r.v}`)
  )
  // Styled pictures are made again when needed: only those a saved edit uses are worth keeping.
  const styles = new Set(
    (
      db
        .prepare(
          "SELECT media_id AS id, json_extract(params, '$.style.id') AS s FROM edits WHERE s IS NOT NULL"
        )
        .all() as {
        id: number
        s: string
      }[]
    ).map((r) => `${r.id}-${r.s}`)
  )
  // What AI tools made for saved edits: masks of their AI areas, colourised photos, erase patches.
  const aiUsed = new Set<string>()
  for (const r of db.prepare('SELECT media_id AS id, params FROM edits').all() as {
    id: number
    params: string
  }[]) {
    let p
    try {
      p = normalizeEdits(JSON.parse(r.params))
    } catch {
      continue
    }
    for (const a of p.areas)
      if (a.ai?.points)
        aiUsed.add(
          `select:${r.id}:${createHash('sha256').update(pointsSpec(a.ai.points)).digest('hex').slice(0, 16)}`
        )
      else if (a.ai) aiUsed.add(`masks:${r.id}:${a.ai.model}:${[...a.ai.parts].sort().join('+')}`)
    if (p.colorize > 0) aiUsed.add(`colorized:${r.id}`)
    if (p.haze || p.lensBlur.amount > 0 || p.areas.some((a) => a.kind === 'depth'))
      aiUsed.add(`depth:${r.id}`)
    if (p.deblur > 0) aiUsed.add(`deblurred:${r.id}`)
    if (p.restore > 0) aiUsed.add(`restored:${r.id}`)
    for (const e of p.erasures) aiUsed.add(`erase:${r.id}:${strokesHash(e.strokes)}`)
  }
  const AI_KINDS = ['masks', 'colorized', 'erase', 'select', 'depth', 'deblurred', 'restored']
  const AI_NAME = /^(\d+)-\d+-\d+-([a-z0-9-]+?)-[0-9a-f]{8}(?:-(.+?))?\.(png|json)$/
  const now = Date.now()
  let removed = 0
  let freedBytes = 0
  const root = cacheRoot(userData)
  for (const kind of [
    'thumbs',
    'previews',
    'fullres',
    'edited',
    'styled',
    'masks',
    'colorized',
    'erase',
    'select',
    'depth',
    'deblurred',
    'restored'
  ]) {
    for await (const f of files(join(root, kind))) {
      const name = basename(f)
      const s = await stat(f).catch(() => null)
      if (!s) continue
      let orphan: boolean
      if (s.mtimeMs >= cutoff) orphan = false
      else if (name.endsWith('.tmp')) orphan = now - s.mtimeMs > TEMP_GRACE_MS
      else if (kind === 'styled') {
        const m = name.match(/^(\d+)-\d+-\d+-([a-z0-9-]+?)(?:-[0-9a-f]{16})?\.png$/)
        orphan = name.endsWith('.png') && !(m && styles.has(`${m[1]}-${m[2]}`))
      } else if (AI_KINDS.includes(kind)) {
        // made again when needed: kept only while a saved edit uses them
        const m = AI_NAME.exec(name)
        const key =
          m &&
          (kind === 'masks'
            ? `masks:${m[1]}:${m[2]}:${m[3]}`
            : kind === 'erase'
              ? `erase:${m[1]}:${m[3]}`
              : kind === 'select'
                ? `select:${m[1]}:${(m[3] ?? '').slice(0, 16)}`
                : `${kind}:${m[1]}`)
        orphan = !key || !aiUsed.has(key)
      } else if (kind === 'edited') {
        const m = name.match(/^(.+-e\d+)\.(webp|jpg)$/)
        orphan = !!m && !edited.has(m[1])
      } else {
        const m = name.match(/^([^.]+)\.(webp|jpg)$/)
        orphan = !!m && !hashes.has(m[1])
      }
      if (!orphan || !f.startsWith(root + sep)) continue // never outside <userData>/cache
      try {
        await rm(f, { force: true })
        removed++
        freedBytes += s.size
      } catch {
        // in use or already gone: leave it
      }
    }
  }
  return { removed, freedBytes }
}

export function countMissing(db: Db): number {
  return (
    db.prepare("SELECT COUNT(*) AS n FROM media WHERE status = 'missing'").get() as { n: number }
  ).n
}

/** Forget library items whose files are gone (rows only — never files). Edits/album links cascade. */
export function removeMissing(db: Db): number {
  return Number(db.prepare("DELETE FROM media WHERE status = 'missing'").run().changes)
}
