import type { Decision, GroupDetail, GroupSummary, Strictness } from '@shared/types'
import { transaction, type Db } from '../db/db'
import { forChunks, itemsByIds } from './media'

const USER_PICK_REASON = 'Your pick'
const STRICTNESS: Strictness[] = ['strict', 'normal', 'loose']

interface SummaryRow {
  id: number
  size: number
  best_id: number
  taken_at: number
  needs_review: number
  edited: number
}

// One pass over group_members; decisions and constraint flags come from small indexed lookups.
const SUMMARY_SQL = `
  SELECT gm.group_id AS id, count(*) AS size, coalesce(gb.media_id, min(gm.media_id)) AS best_id,
    max(m.taken_at) AS taken_at,
    count(*) > count(rd.media_id) AS needs_review,
    max(gm.media_id IN (SELECT media_a FROM group_constraints UNION ALL SELECT media_b FROM group_constraints)) AS edited
  FROM group_members gm
  JOIN media m ON m.id = gm.media_id AND m.status != 'missing'
  LEFT JOIN review_decisions rd ON rd.media_id = gm.media_id
  LEFT JOIN group_best gb ON gb.group_id = gm.group_id
  GROUP BY gm.group_id`

function summaryFilter(filter: { needsReview?: boolean }): string {
  return filter.needsReview ? 'WHERE needs_review = 1 AND size > 1' : 'WHERE size > 1'
}

export function listGroups(db: Db, filter: { needsReview?: boolean }, offset: number, limit: number): GroupSummary[] {
  const rows = db
    .prepare(`SELECT * FROM (${SUMMARY_SQL}) ${summaryFilter(filter)} ORDER BY taken_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(limit, offset) as unknown as SummaryRow[]
  const covers = db.prepare(
    `SELECT gm.media_id FROM group_members gm WHERE gm.group_id = ?
     ORDER BY CASE WHEN gm.media_id = ? THEN 0 ELSE 1 END, gm.rank LIMIT 4`
  )
  return rows.map((r) => ({
    id: r.id,
    size: r.size,
    bestId: r.best_id,
    takenAt: r.taken_at,
    needsReview: r.needs_review === 1,
    edited: r.edited === 1,
    coverIds: (covers.all(r.id, r.best_id) as { media_id: number }[]).map((c) => c.media_id)
  }))
}

export function countGroups(db: Db, filter: { needsReview?: boolean }): number {
  return (db.prepare(`SELECT count(*) AS n FROM (${SUMMARY_SQL}) ${summaryFilter(filter)}`).get() as { n: number }).n
}

export function getGroup(db: Db, id: number): GroupDetail | null {
  const rows = db
    .prepare(
      `SELECT gm.media_id, gm.rank, gm.score, gm.reason, gm.best, rd.decision
       FROM group_members gm JOIN media m ON m.id = gm.media_id AND m.status != 'missing'
       LEFT JOIN review_decisions rd ON rd.media_id = gm.media_id
       WHERE gm.group_id = ? ORDER BY gm.rank`
    )
    .all(id) as { media_id: number; rank: number; score: number; reason: string | null; best: number; decision: Decision | null }[]
  if (!rows.length) return null
  const best =
    (db.prepare('SELECT media_id FROM group_best WHERE group_id = ?').get(id) as { media_id: number } | undefined)
      ?.media_id ?? rows[0].media_id
  const items = itemsByIds(db, rows.map((r) => r.media_id))
  const anyDecided = rows.some((r) => r.decision)
  const members = rows
    .filter((r) => items.has(r.media_id))
    .map((r) => {
      const isBest = r.media_id === best
      const userPick = isBest && r.decision === 'best' && r.best !== 1
      return {
        item: items.get(r.media_id)!,
        rank: r.rank,
        score: r.score,
        reason: isBest ? (userPick || r.decision === 'best' ? USER_PICK_REASON : r.reason) : null,
        isBest,
        decision: r.decision ?? null,
        isNew: anyDecided && !r.decision
      }
    })
    .sort((a, b) => Number(b.isBest) - Number(a.isBest) || a.rank - b.rank)
  return { id, members, edited: isEdited(db, rows.map((r) => r.media_id)) }
}

function isEdited(db: Db, ids: number[]): boolean {
  let edited = false
  forChunks(ids, (c, ph) => {
    if (edited) return
    edited = !!db.prepare(`SELECT 1 FROM group_constraints WHERE media_a IN (${ph}) OR media_b IN (${ph}) LIMIT 1`).get(...c, ...c)
  })
  return edited
}

function groupOf(db: Db, mediaId: number): number | null {
  const r = db.prepare('SELECT group_id FROM group_members WHERE media_id = ?').get(mediaId) as { group_id: number } | undefined
  return r?.group_id ?? null
}

/** Recompute a group's effective best: the latest user "best" decision, else the engine's pick. */
/** The stack cover: the user's Best, else the engine's pick, else the top-ranked photo — never a rejected one while any member isn't. */
export function refreshGroupBest(db: Db, groupId: number): void {
  const r = db
    .prepare(
      `SELECT coalesce(
        (SELECT gm.media_id FROM group_members gm JOIN review_decisions rd ON rd.media_id = gm.media_id
          WHERE gm.group_id = ? AND rd.decision = 'best' ORDER BY rd.decided_at DESC, gm.media_id LIMIT 1),
        (SELECT gm.media_id FROM group_members gm WHERE gm.group_id = ? AND gm.best = 1 AND NOT EXISTS
          (SELECT 1 FROM review_decisions rd WHERE rd.media_id = gm.media_id AND rd.decision = 'reject') LIMIT 1),
        (SELECT gm.media_id FROM group_members gm WHERE gm.group_id = ? AND NOT EXISTS
          (SELECT 1 FROM review_decisions rd WHERE rd.media_id = gm.media_id AND rd.decision = 'reject') ORDER BY gm.rank LIMIT 1),
        (SELECT media_id FROM group_members WHERE group_id = ? AND best = 1 LIMIT 1),
        (SELECT media_id FROM group_members WHERE group_id = ? ORDER BY rank LIMIT 1)) AS id`
    )
    .get(groupId, groupId, groupId, groupId, groupId) as { id: number | null }
  if (r.id == null) db.prepare('DELETE FROM group_best WHERE group_id = ?').run(groupId)
  else
    db.prepare(
      'INSERT INTO group_best (group_id, media_id) VALUES (?, ?) ON CONFLICT(group_id) DO UPDATE SET media_id = excluded.media_id'
    ).run(groupId, r.id)
}

export function setDecision(db: Db, ids: number[], decision: Decision | null): void {
  const now = Date.now()
  transaction(db, () => {
    for (const id of ids) {
      if (decision === null) {
        db.prepare('DELETE FROM review_decisions WHERE media_id = ?').run(id)
        continue
      }
      if (decision === 'best') {
        const g = groupOf(db, id)
        if (g != null)
          db.prepare(
            `UPDATE review_decisions SET decision = 'keep', decided_at = ?
             WHERE decision = 'best' AND media_id != ? AND media_id IN (SELECT media_id FROM group_members WHERE group_id = ?)`
          ).run(now, id, g)
      }
      db.prepare(
        `INSERT INTO review_decisions (media_id, decision, decided_at) VALUES (?, ?, ?)
         ON CONFLICT(media_id) DO UPDATE SET decision = excluded.decision, decided_at = excluded.decided_at`
      ).run(id, decision, now)
      if (decision === 'reject') db.prepare("UPDATE media SET flag = 'reject' WHERE id = ?").run(id)
      else db.prepare("UPDATE media SET flag = 'none' WHERE id = ? AND flag = 'reject'").run(id)
    }
    const groups = new Set(ids.map((id) => groupOf(db, id)).filter((g): g is number => g != null))
    for (const g of groups) refreshGroupBest(db, g)
  })
}

const pair = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a])

function setConstraint(db: Db, a: number, b: number, kind: 'must_link' | 'cannot_link'): void {
  if (a === b) return
  const [x, y] = pair(a, b)
  db.prepare(
    `INSERT INTO group_constraints (media_a, media_b, kind) VALUES (?, ?, ?)
     ON CONFLICT(media_a, media_b) DO UPDATE SET kind = excluded.kind`
  ).run(x, y, kind)
}

function deleteConstraint(db: Db, a: number, b: number, kind: 'must_link' | 'cannot_link'): void {
  const [x, y] = pair(a, b)
  db.prepare('DELETE FROM group_constraints WHERE media_a = ? AND media_b = ? AND kind = ?').run(x, y, kind)
}

function memberIds(db: Db, groupId: number): number[] {
  return (db.prepare('SELECT media_id FROM group_members WHERE group_id = ? ORDER BY media_id').all(groupId) as { media_id: number }[]).map(
    (r) => r.media_id
  )
}

/** Photos connected to any of `ids` through must_link constraints (including `ids`). */
function mustComponent(db: Db, ids: number[]): Set<number> {
  const seen = new Set(ids)
  const queue = [...ids]
  const q = db.prepare(
    "SELECT media_a AS a, media_b AS b FROM group_constraints WHERE kind = 'must_link' AND (media_a = ? OR media_b = ?)"
  )
  while (queue.length) {
    const id = queue.pop()!
    for (const r of q.all(id, id) as { a: number; b: number }[]) {
      const other = r.a === id ? r.b : r.a
      if (!seen.has(other)) {
        seen.add(other)
        queue.push(other)
      }
    }
  }
  return seen
}

/**
 * Link `ids` in a star around one anchor. The anchor is a photo the engine has analysed when possible
 * (unanalysed photos are left out of grouping, which would otherwise disconnect the rest).
 */
function star(db: Db, ids: number[]): void {
  const sorted = [...new Set(ids)].sort((a, b) => a - b)
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length; j++) deleteConstraint(db, sorted[i], sorted[j], 'must_link')
  if (sorted.length < 2) return
  const isAnalysed = db.prepare("SELECT 1 FROM analysis WHERE media_id = ? AND status = 'ok'")
  const anchor = sorted.find((id) => isAnalysed.get(id)) ?? sorted[0]
  for (const id of sorted) if (id !== anchor) setConstraint(db, id, anchor, 'must_link')
}

function photoIds(db: Db, ids: number[]): number[] {
  const out: number[] = []
  forChunks(ids, (c, ph) => {
    for (const r of db.prepare(`SELECT id FROM media WHERE kind = 'photo' AND id IN (${ph})`).all(...c) as { id: number }[])
      out.push(r.id)
  })
  return out
}

/** Put the given photos in one group (covers create, add-to and merge). Videos are left out. */
export function groupTogether(db: Db, ids: number[]): void {
  const photos = [...new Set(photoIds(db, ids))].sort((a, b) => a - b)
  if (photos.length < 2) return
  transaction(db, () => {
    for (let i = 0; i < photos.length; i++)
      for (let j = i + 1; j < photos.length; j++) deleteConstraint(db, photos[i], photos[j], 'cannot_link')
    star(db, [...mustComponent(db, photos)])
  })
}

export function removeFromGroup(db: Db, mediaId: number, groupId: number): void {
  transaction(db, () => {
    const component = mustComponent(db, [mediaId])
    component.delete(mediaId)
    db.prepare("DELETE FROM group_constraints WHERE kind = 'must_link' AND (media_a = ? OR media_b = ?)").run(mediaId, mediaId)
    if (component.size > 1) star(db, [...component])
    for (const other of memberIds(db, groupId)) if (other !== mediaId) setConstraint(db, mediaId, other, 'cannot_link')
  })
}

export function ungroup(db: Db, groupId: number): void {
  const ids = memberIds(db, groupId)
  transaction(db, () => {
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) setConstraint(db, ids[i], ids[j], 'cannot_link')
  })
}

export function resetGroup(db: Db, groupId: number): void {
  const ids = memberIds(db, groupId)
  forChunks(ids, (c, ph) =>
    db.prepare(`DELETE FROM group_constraints WHERE media_a IN (${ph}) OR media_b IN (${ph})`).run(...c, ...c)
  )
}

export function getStrictness(db: Db): Strictness {
  const r = db.prepare("SELECT value FROM settings WHERE key = 'grouping_strictness'").get() as { value: string } | undefined
  return r && STRICTNESS.includes(r.value as Strictness) ? (r.value as Strictness) : 'normal'
}

export function setStrictness(db: Db, s: Strictness): void {
  if (!STRICTNESS.includes(s)) throw new Error(`unknown strictness ${s}`)
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('grouping_strictness', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(s)
}

/** Member ids of a group (for scoped analysis). */
export function groupMemberIds(db: Db, groupId: number): number[] {
  return memberIds(db, groupId)
}

/**
 * "Keep best, delete others": the photos to move to the trash — every present member of each group (or of one group)
 * except its effective best (the user's pick, else the suggestion; the top-ranked present photo when that one is gone)
 * and any member the user marked Keep or Best. `groups` counts the groups that contribute at least one photo.
 */
export function keepBestPlan(db: Db, groupId?: number): { groups: number; ids: number[] } {
  const rows = db
    .prepare(
      `SELECT gm.group_id AS g, gm.media_id AS id, gb.media_id AS best, rd.decision AS decision
       FROM group_members gm
       JOIN media m ON m.id = gm.media_id AND m.status != 'missing'
       LEFT JOIN group_best gb ON gb.group_id = gm.group_id
       LEFT JOIN review_decisions rd ON rd.media_id = gm.media_id
       ${groupId == null ? '' : 'WHERE gm.group_id = ?'}
       ORDER BY gm.group_id, gm.rank, gm.media_id`
    )
    .all(...(groupId == null ? [] : [groupId])) as { g: number; id: number; best: number | null; decision: Decision | null }[]
  const byGroup = new Map<number, typeof rows>()
  for (const r of rows) byGroup.set(r.g, [...(byGroup.get(r.g) ?? []), r])
  const ids: number[] = []
  let groups = 0
  for (const members of byGroup.values()) {
    if (members.length < 2) continue
    // The best photo is gone from disk: keep the top-ranked one the user didn't reject (as refreshGroupBest would).
    const best = members.some((m) => m.id === members[0].best)
      ? members[0].best
      : (members.find((m) => m.decision !== 'reject') ?? members[0]).id
    const out = members.filter((m) => m.id !== best && m.decision !== 'keep' && m.decision !== 'best').map((m) => m.id)
    if (out.length) groups++
    ids.push(...out)
  }
  return { groups, ids }
}
