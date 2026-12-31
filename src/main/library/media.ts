import type {
  CompanionRole, Flag, MediaDetail, MediaItem, MediaKind, MediaQuery, SortOrder, MediaStatus, ThumbState, TimelineBucket
} from '@shared/types'
import type { Db } from '../db/db'
import { foldText, searchText } from '../db/schema'
import { peopleNamed, showsPerson } from './people'
import { ensureHits } from './search'

export interface MediaRow {
  id?: number
  folderId: number
  path: string
  name: string
  kind: MediaKind
  size: number
  mtimeMs: number
  contentHash: string
  width: number | null
  height: number | null
  orientation: number | null
  takenAt: number
  cameraMake: string | null
  cameraModel: string | null
  lat: number | null
  lon: number | null
  durationMs: number | null
}

/** Columns needed for a stored row (status/thumb state included). */
export interface StoredMedia extends MediaRow {
  id: number
  status: MediaStatus
  thumbState: ThumbState
}

type SqlValue = string | number | null

const ITEM_COLS = `m.id, m.name, m.kind, m.width, m.height, m.taken_at, m.rating, m.flag, m.thumb_state,
  m.duration_ms, m.status, (SELECT group_concat(role) FROM companions c WHERE c.media_id = m.id) AS roles,
  gmx.group_id AS group_id, (SELECT count(*) FROM group_members g2 WHERE g2.group_id = gmx.group_id) AS group_size,
  coalesce((SELECT version FROM edits e WHERE e.media_id = m.id), 0) AS edit_version`

interface ItemRow {
  id: number
  name: string
  kind: MediaKind
  width: number | null
  height: number | null
  taken_at: number
  rating: number
  flag: Flag
  thumb_state: ThumbState
  duration_ms: number | null
  status: MediaStatus
  roles: string | null
  group_id: number | null
  group_size: number
  edit_version: number
}

function toItem(r: ItemRow): MediaItem {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    width: r.width,
    height: r.height,
    takenAt: r.taken_at,
    rating: r.rating,
    flag: r.flag,
    thumbState: r.thumb_state,
    durationMs: r.duration_ms,
    status: r.status,
    companionRoles: r.roles ? (r.roles.split(',') as CompanionRole[]) : [],
    groupId: r.group_id ?? null,
    groupSize: r.group_id == null ? 0 : r.group_size,
    editVersion: r.edit_version
  }
}

/** Insert, or update the row with the same path; returns the media id. */
export function upsertMedia(db: Db, r: MediaRow): number {
  const row = db
    .prepare(
      `INSERT INTO media (folder_id, path, name, kind, size, mtime_ms, content_hash, width, height, orientation,
         taken_at, camera_make, camera_model, lat, lon, duration_ms, indexed_at, search_text)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(path) DO UPDATE SET folder_id=excluded.folder_id, name=excluded.name, kind=excluded.kind,
         size=excluded.size, mtime_ms=excluded.mtime_ms, content_hash=excluded.content_hash, width=excluded.width,
         height=excluded.height, orientation=excluded.orientation, taken_at=excluded.taken_at,
         camera_make=excluded.camera_make, camera_model=excluded.camera_model, lat=excluded.lat, lon=excluded.lon,
         duration_ms=excluded.duration_ms, indexed_at=excluded.indexed_at, search_text=excluded.search_text,
         status='ok', thumb_state='pending',
         place=CASE WHEN media.lat IS excluded.lat AND media.lon IS excluded.lon THEN media.place END,
         place_search=CASE WHEN media.lat IS excluded.lat AND media.lon IS excluded.lon THEN media.place_search END
       RETURNING id`
    )
    .get(
      r.folderId, r.path, r.name, r.kind, r.size, r.mtimeMs, r.contentHash, r.width, r.height, r.orientation,
      r.takenAt, r.cameraMake, r.cameraModel, r.lat, r.lon, r.durationMs, Date.now(), searchText(r.path, r.cameraModel)
    ) as { id: number }
  return row.id
}

const STORED_COLS = `id, folder_id, path, name, kind, size, mtime_ms, content_hash, width, height, orientation,
  taken_at, camera_make, camera_model, lat, lon, duration_ms, status, thumb_state`

interface StoredRow {
  id: number
  folder_id: number
  path: string
  name: string
  kind: MediaKind
  size: number
  mtime_ms: number
  content_hash: string
  width: number | null
  height: number | null
  orientation: number | null
  taken_at: number
  camera_make: string | null
  camera_model: string | null
  lat: number | null
  lon: number | null
  duration_ms: number | null
  status: MediaStatus
  thumb_state: ThumbState
}

function toStored(r: StoredRow): StoredMedia {
  return {
    id: r.id,
    folderId: r.folder_id,
    path: r.path,
    name: r.name,
    kind: r.kind,
    size: r.size,
    mtimeMs: r.mtime_ms,
    contentHash: r.content_hash,
    width: r.width,
    height: r.height,
    orientation: r.orientation,
    takenAt: r.taken_at,
    cameraMake: r.camera_make,
    cameraModel: r.camera_model,
    lat: r.lat,
    lon: r.lon,
    durationMs: r.duration_ms,
    status: r.status,
    thumbState: r.thumb_state
  }
}

export function getById(db: Db, id: number): StoredMedia | null {
  const r = db.prepare(`SELECT ${STORED_COLS} FROM media WHERE id = ?`).get(id) as StoredRow | undefined
  return r ? toStored(r) : null
}

export function getByPath(db: Db, path: string): StoredMedia | null {
  const r = db.prepare(`SELECT ${STORED_COLS} FROM media WHERE path = ?`).get(path) as StoredRow | undefined
  return r ? toStored(r) : null
}

export function listByFolder(db: Db, folderId: number): StoredMedia[] {
  return (db.prepare(`SELECT ${STORED_COLS} FROM media WHERE folder_id = ?`).all(folderId) as unknown as StoredRow[]).map(
    toStored
  )
}

export function listByThumbState(db: Db, state: ThumbState): StoredMedia[] {
  return (
    db.prepare(`SELECT ${STORED_COLS} FROM media WHERE thumb_state = ? AND status = 'ok'`).all(state) as unknown as StoredRow[]
  ).map(toStored)
}

export function findRelinkCandidate(db: Db, hash: string, size: number): StoredMedia | null {
  const r = db
    .prepare(
      `SELECT ${STORED_COLS} FROM media WHERE content_hash = ? AND size = ? AND status IN ('missing','offline') LIMIT 1`
    )
    .get(hash, size) as StoredRow | undefined
  return r ? toStored(r) : null
}

/**
 * "This item, or with `stacks` any photo of its group, satisfies `test`": one photo stands for its group, so a match
 * must not disappear behind a best pick that doesn't match. `test` takes the media alias to check.
 */
function anyOfGroup(q: MediaQuery, test: (alias: string) => string): string {
  if (!q.stacks) return `(${test('m')})`
  return `(${test('m')} OR EXISTS (SELECT 1 FROM group_members gmy JOIN media mm ON mm.id = gmy.media_id
    WHERE gmy.group_id = gmx.group_id AND mm.status != 'missing' AND ${test('mm')}))`
}

/** The photo is still the one the engine looked at: its file wasn't replaced, nor its id taken by a new photo. */
export const lookedAt = (alias: string): string =>
  `EXISTS (SELECT 1 FROM analysis an WHERE an.media_id = ${alias}.id AND an.content_hash = ${alias}.content_hash)`

interface TextMatch {
  /** People called this: their photos come first. */
  people: { id: number; name: string; sql: string }[]
  /** Matches by name, folder or camera. */
  name: { sql: string; params: SqlValue[] }
  /** Taken in a place of this name. */
  place: { sql: string; params: SqlValue[] }
  /** Showing these words (read by the text model). */
  words: { sql: string; params: SqlValue[] }
  /** Content-search score, null when it isn't a match; undefined without content search. */
  score?: string
}

function textMatch(db: Db, q: MediaQuery): TextMatch | null {
  const text = q.text?.trim()
  if (!text) return null
  const needle = `%${text.normalize('NFC').toLowerCase().replace(/[\\%_]/g, (c) => '\\' + c)}%`
  const params: SqlValue[] = []
  const sql = anyOfGroup(q, (a) => {
    params.push(needle)
    return `${a}.search_text LIKE ? ESCAPE '\\'`
  })
  const name = { sql, params }
  const like = (s: string): string => s.replace(/[\\%_]/g, (c) => '\\' + c)
  // places: from the start of a word of the name, accents ignored ("da nang" finds "Đà Nẵng")
  const folded = like(foldText(text.normalize('NFC')))
  const place = { sql: '', params: [] as SqlValue[] }
  place.sql = anyOfGroup(q, (a) => {
    place.params.push(`${folded}%`, `% ${folded}%`)
    return `(${a}.place_search LIKE ? ESCAPE '\\' OR ${a}.place_search LIKE ? ESCAPE '\\')`
  })
  // words in the photo: from the start of a word, for the photo as it is now
  const lower = like(text.normalize('NFC').toLowerCase())
  const words = { sql: '', params: [] as SqlValue[] }
  words.sql = anyOfGroup(q, (a) => {
    words.params.push(`% ${lower}%`)
    return `EXISTS (SELECT 1 FROM photo_text pt WHERE pt.media_id = ${a}.id AND pt.content_hash = ${a}.content_hash
      AND ' ' || replace(pt.text, char(10), ' ') LIKE ? ESCAPE '\\')`
  })
  const people = peopleNamed(db, text).map((p) => ({ ...p, sql: anyOfGroup(q, (a) => showsPerson(p.id, a)) }))
  if (q.search == null) return { people, name, place, words }
  ensureHits(db)
  const token = Math.trunc(Number(q.search))
  const own = `(SELECT h.score FROM temp.search_hits h WHERE h.token = ${token} AND h.media_id = m.id AND ${lookedAt('m')})`
  const group = `(SELECT max(h.score) FROM group_members gmy JOIN media mm ON mm.id = gmy.media_id AND mm.status != 'missing' AND ${lookedAt('mm')}
    CROSS JOIN temp.search_hits h ON h.token = ${token} AND h.media_id = gmy.media_id WHERE gmy.group_id = gmx.group_id)`
  return { people, name, place, words, score: q.stacks ? `CASE WHEN gmx.group_id IS NULL THEN ${own} ELSE ${group} END` : own }
}

function where(db: Db, q: MediaQuery): { sql: string; params: SqlValue[]; join: string } {
  const conds = ["m.status != 'missing'"]
  const params: SqlValue[] = []
  let join = ''
  if (q.dirOf != null) {
    // Same directory as that item: same library folder, same path prefix, no further separator.
    const ref = db.prepare('SELECT folder_id, path FROM media WHERE id = ?').get(q.dirOf) as { folder_id: number; path: string } | undefined
    if (!ref) conds.push('0')
    else {
      const cut = Math.max(ref.path.lastIndexOf('/'), ref.path.lastIndexOf('\\'))
      const dir = ref.path.slice(0, cut + 1)
      // Lengths are measured by SQLite (characters), not JS (UTF-16 units): they differ for emoji.
      conds.push('m.folder_id = ?', 'substr(m.path, 1, length(?)) = ?', 'instr(substr(m.path, length(?) + 1), ?) = 0')
      params.push(ref.folder_id, dir, dir, dir, ref.path[cut])
    }
  }
  if (q.kind) {
    conds.push('m.kind = ?')
    params.push(q.kind)
  }
  if (q.folderId != null) {
    conds.push('m.folder_id = ?')
    params.push(q.folderId)
  }
  if (q.dirPath) {
    // One directory (path ends with its separator); `recursive` adds everything below it.
    conds.push('substr(m.path, 1, length(?)) = ?')
    params.push(q.dirPath, q.dirPath)
    if (!q.recursive) {
      conds.push('instr(substr(m.path, length(?) + 1), ?) = 0')
      params.push(q.dirPath, q.dirPath[q.dirPath.length - 1])
    }
  }
  if (q.albumId != null) {
    join = 'JOIN album_items ai ON ai.media_id = m.id AND ai.album_id = ?'
    params.unshift(q.albumId)
  }
  if (q.collectionId != null) {
    const c = Math.trunc(Number(q.collectionId))
    conds.push(
      anyOfGroup(
        q,
        (a) => `EXISTS (SELECT 1 FROM collection_items ci WHERE ci.collection_id = ${c} AND ci.media_id = ${a}.id)
          AND NOT EXISTS (SELECT 1 FROM collection_excluded cx WHERE cx.collection_id = ${c} AND cx.media_id = ${a}.id) AND ${lookedAt(a)}`
      )
    )
  }
  if (q.personId != null) conds.push(anyOfGroup(q, (a) => showsPerson(q.personId!, a)))
  if (q.removedFromPerson != null) {
    conds.push('EXISTS (SELECT 1 FROM person_excluded px WHERE px.person_id = ? AND px.media_id = m.id)')
    params.push(q.removedFromPerson)
  }
  if (q.removedFrom != null) {
    conds.push('EXISTS (SELECT 1 FROM collection_excluded cx WHERE cx.collection_id = ? AND cx.media_id = m.id)')
    params.push(q.removedFrom)
  }
  if (q.minRating) {
    conds.push('m.rating >= ?')
    params.push(q.minRating)
  }
  if (q.edited) conds.push('EXISTS (SELECT 1 FROM edits e WHERE e.media_id = m.id)')
  if (q.flag) {
    conds.push('m.flag = ?')
    params.push(q.flag)
  }
  if (q.dateFrom != null) {
    conds.push('m.taken_at >= ?')
    params.push(q.dateFrom)
  }
  if (q.dateTo != null) {
    conds.push('m.taken_at <= ?')
    params.push(q.dateTo)
  }
  if (q.stacks) {
    // Hide a group member when another member is its group's best (and that one is still there to stand for it).
    conds.push(
      "NOT EXISTS (SELECT 1 FROM group_best gb JOIN media best ON best.id = gb.media_id WHERE gb.group_id = gmx.group_id AND gb.media_id != m.id AND best.status != 'missing')"
    )
  }
  if (q.camera) {
    conds.push('m.camera_model = ?')
    params.push(q.camera)
  }
  const t = textMatch(db, q)
  if (t) {
    const any = [...t.people.map((p) => p.sql), t.name.sql, t.place.sql, t.words.sql, ...(t.score ? [`(${t.score}) IS NOT NULL`] : [])]
    conds.push(`(${any.join(' OR ')})`)
    params.push(...t.name.params, ...t.place.params, ...t.words.params)
  }
  return { sql: conds.join(' AND '), params, join }
}

// Ids only grow, so they tell the order photos were added in (indexed_at changes when a file does).
const SORTS: Record<SortOrder, string> = {
  taken_desc: 'm.taken_at DESC, m.id DESC',
  taken_asc: 'm.taken_at ASC, m.id ASC',
  added_desc: 'm.id DESC',
  added_asc: 'm.id ASC',
  name_asc: 'm.name COLLATE NOCASE ASC, m.id ASC',
  name_desc: 'm.name COLLATE NOCASE DESC, m.id DESC',
  size_desc: 'm.size DESC, m.id DESC',
  size_asc: 'm.size ASC, m.id ASC',
  rating_desc: 'm.rating DESC, m.taken_at DESC, m.id DESC',
  rating_asc: 'm.rating ASC, m.taken_at DESC, m.id DESC',
  album: 'ai.position ASC, m.id ASC'
}

/** The order asked for; an album's own order only makes sense in an album. */
const sortOf = (q: MediaQuery): SortOrder => (q.sort in SORTS && (q.sort !== 'album' || q.albumId != null) ? q.sort : 'taken_desc')

function orderBy(db: Db, q: MediaQuery): { sql: string; params: SqlValue[] } {
  const sort = sortOf(q)
  const t = textMatch(db, q)
  // People called this, name matches, places and words in photos, each in the order asked for; then content matches, best first.
  if (t && (t.score || sort !== 'album')) {
    const people = t.people.map((p, i) => `WHEN ${p.sql} THEN ${-1e9 + i}`).join(' ')
    const rank = `WHEN ${t.name.sql} THEN -1e8 WHEN ${t.place.sql} THEN -1e7 WHEN ${t.words.sql} THEN -1e6`
    return {
      sql: `CASE ${people} ${rank} ELSE -(${t.score ?? 0}) END, ${SORTS[sort]}`,
      params: [...t.name.params, ...t.place.params, ...t.words.params]
    }
  }
  return { sql: SORTS[sort], params: [] }
}

const FROM = 'FROM media m JOIN folders f ON f.id = m.folder_id LEFT JOIN group_members gmx ON gmx.media_id = m.id'

export function listMedia(db: Db, q: MediaQuery, offset: number, limit: number): MediaItem[] {
  const w = where(db, q)
  const o = orderBy(db, q)
  const rows = db
    .prepare(`SELECT ${ITEM_COLS} ${FROM} ${w.join} WHERE ${w.sql} ORDER BY ${o.sql} LIMIT ? OFFSET ?`)
    .all(...w.params, ...o.params, limit, offset) as unknown as ItemRow[]
  return rows.map(toItem)
}

/** Directories of a library folder that hold items, each with its direct item count (path ends with its separator). */
export function listDirs(db: Db, folderId: number): { path: string; count: number }[] {
  return db
    .prepare(
      `SELECT substr(path, 1, length(path) - length(name)) AS path, count(*) AS count FROM media
       WHERE folder_id = ? AND status != 'missing' GROUP BY 1 ORDER BY 1`
    )
    .all(folderId) as { path: string; count: number }[]
}

/** Library folder and directory of an item (for "Show folder"). */
export function locateMedia(db: Db, id: number): { folderId: number; dir: string } | null {
  const r = db.prepare('SELECT folder_id, path, name FROM media WHERE id = ?').get(id) as
    | { folder_id: number; path: string; name: string }
    | undefined
  return r ? { folderId: r.folder_id, dir: r.path.slice(0, r.path.length - r.name.length) } : null
}

/** Index of an item in the query's order (as listMedia pages it), or −1 when the query doesn't include it. */
export function mediaPosition(db: Db, q: MediaQuery, id: number): number {
  const w = where(db, q)
  const o = orderBy(db, q)
  const ids = db
    .prepare(`SELECT m.id AS id ${FROM} ${w.join} WHERE ${w.sql} ORDER BY ${o.sql}`)
    .all(...w.params, ...o.params) as { id: number }[]
  return ids.findIndex((r) => r.id === id)
}

export function countMedia(db: Db, q: MediaQuery): number {
  const w = where(db, q)
  const r = db.prepare(`SELECT count(*) AS n ${FROM} ${w.join} WHERE ${w.sql}`).get(...w.params) as { n: number }
  return r.n
}

export function timeline(db: Db, q: MediaQuery): TimelineBucket[] {
  const w = where(db, q)
  const t = textMatch(db, q)
  const counts =
    t &&
    (db
      .prepare(
        `SELECT CASE ${t.people.map((p) => `WHEN ${p.sql} THEN 'person:${p.id}'`).join(' ')} WHEN ${t.name.sql} THEN 'name'
          WHEN ${t.place.sql} THEN 'place' WHEN ${t.words.sql} THEN 'words' ELSE 'content' END AS key, count(*) AS count
          ${FROM} ${w.join} WHERE ${w.sql} GROUP BY key`
      )
      .all(...t.name.params, ...t.place.params, ...t.words.params, ...w.params) as { key: string; count: number }[])
  // sections, unless only names match (no people, places, words or content search): then by month, as before
  if (t && counts && (t.score || t.people.length || counts.some((c) => c.key !== 'name'))) {
    const sections: [string, string][] = [
      ...t.people.map((p): [string, string] => [`person:${p.id}`, p.name]),
      ['name', 'Name matches'],
      ['place', `Taken in “${q.text!.trim()}”`],
      ['words', 'Text in photo'],
      ['content', `Looks like “${q.text!.trim()}”`]
    ]
    return sections.flatMap(([key, title]) => {
      const n = counts.find((c) => c.key === key)?.count ?? 0
      return n ? [{ key, label: `${title} (${n.toLocaleString('en-US')})`, count: n }] : []
    })
  }
  const sort = sortOf(q)
  // months only make sense by date: otherwise one section without a heading
  if (sort !== 'taken_asc' && sort !== 'taken_desc') {
    const count = countMedia(db, q)
    return count ? [{ key: '', count }] : []
  }
  const dir = sort === 'taken_asc' ? 'ASC' : 'DESC'
  return db
    .prepare(
      `SELECT strftime('%Y-%m', m.taken_at / 1000, 'unixepoch', 'localtime') AS key, count(*) AS count
       ${FROM} ${w.join} WHERE ${w.sql} GROUP BY key ORDER BY key ${dir}`
    )
    .all(...w.params) as unknown as TimelineBucket[]
}

export function listCameras(db: Db): string[] {
  return (
    db
      .prepare(
        "SELECT DISTINCT camera_model AS c FROM media WHERE camera_model IS NOT NULL AND status != 'missing' ORDER BY c"
      )
      .all() as { c: string }[]
  ).map((r) => r.c)
}

export function getDetail(db: Db, id: number): MediaDetail | null {
  const item = db.prepare(`SELECT ${ITEM_COLS} ${FROM} WHERE m.id = ?`).get(id) as ItemRow | undefined
  const s = getById(db, id)
  if (!item || !s) return null
  const companions = db
    .prepare('SELECT path, role FROM companions WHERE media_id = ? ORDER BY role, path')
    .all(id) as { path: string; role: CompanionRole }[]
  return {
    ...toItem(item),
    path: s.path,
    size: s.size,
    cameraMake: s.cameraMake,
    cameraModel: s.cameraModel,
    lat: s.lat,
    lon: s.lon,
    place: (db.prepare('SELECT place FROM media WHERE id = ?').get(id) as { place: string | null }).place || null,
    orientation: s.orientation,
    companions: companions.map((c) => ({ path: c.path, role: c.role }))
  }
}

/** SQLite caps bound variables (32,766); run id-list statements in chunks. */
export const ID_CHUNK = 500

export function forChunks(ids: number[], fn: (chunk: number[], placeholders: string) => void): void {
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK)
    fn(chunk, chunk.map(() => '?').join(','))
  }
}

export function setRating(db: Db, ids: number[], rating: number): void {
  forChunks(ids, (c, ph) => db.prepare(`UPDATE media SET rating = ? WHERE id IN (${ph})`).run(rating, ...c))
}

export function setFlag(db: Db, ids: number[], flag: Flag): void {
  forChunks(ids, (c, ph) => db.prepare(`UPDATE media SET flag = ? WHERE id IN (${ph})`).run(flag, ...c))
}

export function setStatus(db: Db, ids: number[], status: MediaStatus): void {
  forChunks(ids, (c, ph) => db.prepare(`UPDATE media SET status = ? WHERE id IN (${ph})`).run(status, ...c))
}

export function setThumbState(db: Db, id: number, state: ThumbState): void {
  db.prepare('UPDATE media SET thumb_state = ? WHERE id = ?').run(state, id)
}

/** Point an existing row at a new location (file moved/renamed); keeps rating, flag, albums. */
export function relinkMedia(db: Db, id: number, to: { folderId: number; path: string; name: string; mtimeMs: number }): void {
  const cam = db.prepare('SELECT camera_model AS c FROM media WHERE id = ?').get(id) as { c: string | null } | undefined
  db.prepare(
    "UPDATE media SET folder_id = ?, path = ?, name = ?, mtime_ms = ?, status = 'ok', search_text = ? WHERE id = ?"
  ).run(to.folderId, to.path, to.name, to.mtimeMs, searchText(to.path, cam?.c ?? null), id)
}

export function replaceCompanions(
  db: Db,
  mediaId: number,
  companions: { path: string; role: CompanionRole; size: number; mtimeMs: number }[]
): void {
  db.prepare('DELETE FROM companions WHERE media_id = ?').run(mediaId)
  const ins = db.prepare(
    `INSERT INTO companions (media_id, path, role, size, mtime_ms) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET media_id = excluded.media_id, role = excluded.role, size = excluded.size,
       mtime_ms = excluded.mtime_ms`
  )
  for (const c of companions) ins.run(mediaId, c.path, c.role, c.size, c.mtimeMs)
}

/** MediaItems for the given ids (any order; missing ids are skipped). */
export function itemsByIds(db: Db, ids: number[]): Map<number, MediaItem> {
  const out = new Map<number, MediaItem>()
  forChunks(ids, (c, ph) => {
    const rows = db.prepare(`SELECT ${ITEM_COLS} ${FROM} WHERE m.id IN (${ph})`).all(...c) as unknown as ItemRow[]
    for (const r of rows) out.set(r.id, toItem(r))
  })
  return out
}
