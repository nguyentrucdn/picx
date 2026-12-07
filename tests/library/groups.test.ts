import { describe, expect, test } from 'vitest'
import type { Db } from '../../src/main/db/db'
import { addFolder } from '../../src/main/library/folders'
import {
  keepBestPlan, refreshGroupBest, countGroups, getGroup, getStrictness, groupTogether, listGroups, removeFromGroup, resetGroup, setDecision,
  setStrictness, ungroup
} from '../../src/main/library/groups'
import { countMedia, getDetail, listMedia, timeline } from '../../src/main/library/media'
import { insert, memDb } from '../helpers/db'

const q = { sort: 'taken_desc' as const }

/** Simulate the engine writing groups: each group is [[id, best?, reason?], ...] in rank order. */
function engineGroups(db: Db, groups: [number, boolean, string?][][]): void {
  db.exec('DELETE FROM groups')
  for (const g of groups) {
    const { lastInsertRowid } = db.prepare('INSERT INTO groups (created_at) VALUES (0)').run()
    g.forEach(([id, best, reason], i) =>
      db
        .prepare('INSERT INTO group_members (media_id, group_id, rank, best, score, reason) VALUES (?,?,?,?,?,?)')
        .run(id, Number(lastInsertRowid), i + 1, best ? 1 : 0, 1 - i * 0.1, reason ?? null)
    )
    refreshGroupBest(db, Number(lastInsertRowid)) // the engine writes group_best on every regroup
  }
}

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  const ids = Array.from({ length: 6 }, (_, i) => insert(db, folder.id, { takenAt: 1000 * (i + 1) }))
  engineGroups(db, [
    [[ids[0], true, 'sharpest'], [ids[1], false], [ids[2], false]],
    [[ids[3], true, 'eyes open'], [ids[4], false]]
  ])
  return { db, ids }
}

function analysed(db: Db, ids: number[]): void {
  for (const id of ids)
    db.prepare(
      "INSERT INTO analysis (media_id, content_hash, model_version, status, analyzed_at) SELECT id, content_hash, 1, 'ok', 0 FROM media WHERE id = ?"
    ).run(id)
}

type Constraint = { media_a: number; media_b: number; kind: string }
const constraints = (db: Db): Constraint[] =>
  db.prepare('SELECT media_a, media_b, kind FROM group_constraints ORDER BY media_a, media_b').all() as Constraint[]

describe('groups and decisions', () => {
  test('lists groups newest first with best, size and review state', () => {
    const { db, ids } = setup()
    const gs = listGroups(db, {}, 0, 10)
    expect(gs.map((g) => [g.size, g.bestId, g.needsReview, g.edited])).toEqual([
      [2, ids[3], true, false],
      [3, ids[0], true, false]
    ])
    expect(gs[1].coverIds[0]).toBe(ids[0])
    expect(countGroups(db, { needsReview: true })).toBe(2)
  })

  test('engine best and reason, overridden by a user pick', () => {
    const { db, ids } = setup()
    const gid = listGroups(db, {}, 0, 10)[1].id
    let g = getGroup(db, gid)!
    expect(g.members[0]).toMatchObject({ isBest: true, reason: 'sharpest' })
    expect(g.members[0].item.id).toBe(ids[0])
    setDecision(db, [ids[2]], 'best')
    g = getGroup(db, gid)!
    expect(g.members[0].item.id).toBe(ids[2])
    expect(g.members[0]).toMatchObject({ isBest: true, reason: 'Your pick', decision: 'best' })
    expect(g.members.filter((m) => m.isBest)).toHaveLength(1)
  })

  test('a new best replaces the previous user pick in the same group', () => {
    const { db, ids } = setup()
    setDecision(db, [ids[1]], 'best')
    setDecision(db, [ids[2]], 'best')
    const g = getGroup(db, listGroups(db, {}, 0, 10)[1].id)!
    const byId = Object.fromEntries(g.members.map((m) => [m.item.id, m.decision]))
    expect(byId[ids[2]]).toBe('best')
    expect(byId[ids[1]]).toBe('keep')
  })

  test('reject sets the reject flag; keep clears it; null removes the decision', () => {
    const { db, ids } = setup()
    setDecision(db, [ids[1]], 'reject')
    expect(getDetail(db, ids[1])!.flag).toBe('reject')
    setDecision(db, [ids[1]], 'keep')
    expect(getDetail(db, ids[1])!.flag).toBe('none')
    setDecision(db, [ids[1]], null)
    expect(getGroup(db, listGroups(db, {}, 0, 10)[1].id)!.members.find((m) => m.item.id === ids[1])!.decision).toBeNull()
  })

  test('a fully decided group leaves the review queue; a new member brings it back as new', () => {
    const { db, ids } = setup()
    setDecision(db, [ids[3]], 'best')
    setDecision(db, [ids[4]], 'reject')
    expect(listGroups(db, { needsReview: true }, 0, 10)).toHaveLength(1)
    // regroup: ids[5] joins the reviewed group
    engineGroups(db, [
      [[ids[0], true], [ids[1], false], [ids[2], false]],
      [[ids[3], true], [ids[4], false], [ids[5], false]]
    ])
    const review = listGroups(db, { needsReview: true }, 0, 10)
    expect(review).toHaveLength(2)
    const g = getGroup(db, review[0].id)!
    expect(g.members.find((m) => m.item.id === ids[5])!.isNew).toBe(true)
    expect(g.members.find((m) => m.item.id === ids[4])!).toMatchObject({ isNew: false, decision: 'reject' })
  })

  test('stacks hide non-best members and carry the group size', () => {
    const { db, ids } = setup()
    expect(countMedia(db, { ...q, stacks: true })).toBe(3)
    const items = listMedia(db, { ...q, stacks: true }, 0, 10)
    expect(items.map((i) => i.id)).toEqual([ids[5], ids[3], ids[0]])
    expect(items.find((i) => i.id === ids[0])).toMatchObject({ groupSize: 3 })
    expect(items.find((i) => i.id === ids[5])).toMatchObject({ groupId: null, groupSize: 0 })
    expect(timeline(db, { ...q, stacks: true }).reduce((n, b) => n + b.count, 0)).toBe(3)
    setDecision(db, [ids[2]], 'best')
    expect(listMedia(db, { ...q, stacks: true }, 0, 10).map((i) => i.id)).toContain(ids[2])
    expect(countMedia(db, q)).toBe(6)
  })
})

test('a group whose best photo is missing from disk still shows its other photos', () => {
  const { db, ids } = setup()
  db.prepare("UPDATE media SET status = 'missing' WHERE id = ?").run(ids[3])
  expect(listMedia(db, { ...q, stacks: true }, 0, 10).map((i) => i.id)).toEqual([ids[5], ids[4], ids[0]])
})

describe('manual group editing', () => {
  test('group together links every photo to one analysed anchor and removes opposing cannot_links', () => {
    const { db, ids } = setup()
    db.prepare("INSERT INTO group_constraints VALUES (?, ?, 'cannot_link')").run(ids[0], ids[5])
    analysed(db, [ids[3]])
    groupTogether(db, [ids[5], ids[0], ids[3]])
    expect(constraints(db)).toEqual([
      { media_a: ids[0], media_b: ids[3], kind: 'must_link' },
      { media_a: ids[3], media_b: ids[5], kind: 'must_link' }
    ])
  })

  test('videos are left out of manual groups', () => {
    const { db, ids } = setup()
    const v = insert(db, 1, { kind: 'video', path: '/lib/v.mp4' })
    groupTogether(db, [ids[0], v, ids[5]])
    expect(constraints(db)).toEqual([{ media_a: ids[0], media_b: ids[5], kind: 'must_link' }])
  })

  test('removing a member or the anchor keeps the rest of a manual group together', () => {
    const { db, ids } = setup()
    analysed(db, [ids[5]])
    groupTogether(db, [ids[0], ids[3], ids[5]]) // anchor = ids[5], the analysed photo
    const must = () => constraints(db).filter((c) => c.kind === 'must_link')
    expect(must()).toEqual([
      { media_a: ids[0], media_b: ids[5], kind: 'must_link' },
      { media_a: ids[3], media_b: ids[5], kind: 'must_link' }
    ])
    engineGroups(db, [[[ids[0], true], [ids[3], false], [ids[5], false]]])
    removeFromGroup(db, ids[3], listGroups(db, {}, 0, 10)[0].id)
    expect(must()).toEqual([{ media_a: ids[0], media_b: ids[5], kind: 'must_link' }])

    groupTogether(db, [ids[1], ids[2], ids[5]])
    engineGroups(db, [[[ids[0], true], [ids[1], false], [ids[2], false], [ids[5], false]]])
    removeFromGroup(db, ids[5], listGroups(db, {}, 0, 10)[0].id) // remove the anchor
    const left = new Set(must().flatMap((c) => [c.media_a, c.media_b]))
    expect([...left].sort((a, b) => a - b)).toEqual([ids[0], ids[1], ids[2]])
    expect(must()).toHaveLength(2)
  })

  test('remove from group adds cannot_links to the remaining members and marks it edited', () => {
    const { db, ids } = setup()
    const gid = listGroups(db, {}, 0, 10)[1].id
    removeFromGroup(db, ids[1], gid)
    expect(constraints(db)).toEqual([
      { media_a: ids[0], media_b: ids[1], kind: 'cannot_link' },
      { media_a: ids[1], media_b: ids[2], kind: 'cannot_link' }
    ])
    expect(listGroups(db, {}, 0, 10)[1].edited).toBe(true)
  })

  test('ungroup separates every pair; reset clears the group’s constraints', () => {
    const { db, ids } = setup()
    const gid = listGroups(db, {}, 0, 10)[1].id
    ungroup(db, gid)
    expect(constraints(db)).toHaveLength(3)
    resetGroup(db, gid)
    expect(constraints(db)).toEqual([])
    expect(getGroup(db, gid)!.edited).toBe(false)
    expect(ids).toHaveLength(6)
  })

  test('strictness defaults to normal and round-trips', () => {
    const { db } = setup()
    expect(getStrictness(db)).toBe('normal')
    setStrictness(db, 'loose')
    expect(getStrictness(db)).toBe('loose')
  })
})

describe('stack cover never shows a rejected photo', () => {
  test('an engine pick the user already rejected (e.g. after a merge) is skipped for the next-ranked kept photo', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const ids = Array.from({ length: 3 }, (_, i) => insert(db, folder.id, { takenAt: 1000 * (i + 1) }))
    setDecision(db, [ids[0]], 'reject')
    engineGroups(db, [[[ids[0], true], [ids[1], false], [ids[2], false]]])
    const cover = db.prepare('SELECT media_id AS id FROM group_best').get() as { id: number }
    expect(cover.id).toBe(ids[1])
  })

  test('when every member is rejected the engine pick is still the cover', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const ids = Array.from({ length: 2 }, (_, i) => insert(db, folder.id, { takenAt: 1000 * (i + 1) }))
    setDecision(db, ids, 'reject')
    engineGroups(db, [[[ids[0], true], [ids[1], false]]])
    expect((db.prepare('SELECT media_id AS id FROM group_best').get() as { id: number }).id).toBe(ids[0])
  })
})

describe('keepBestPlan', () => {
  test('every group: all but the suggested best', () => {
    const { db, ids } = setup()
    expect(keepBestPlan(db)).toEqual({ groups: 2, ids: [ids[1], ids[2], ids[4]] })
  })

  test('the user pick is kept instead of the suggestion; Keep and Best decisions stay', () => {
    const { db, ids } = setup()
    setDecision(db, [ids[2]], 'best')
    setDecision(db, [ids[1]], 'keep')
    expect(keepBestPlan(db).ids).toEqual([ids[0], ids[4]])
  })

  test('one group only', () => {
    const { db, ids } = setup()
    const g = getGroup(db, (db.prepare('SELECT group_id FROM group_members WHERE media_id = ?').get(ids[3]) as { group_id: number }).group_id)!
    expect(keepBestPlan(db, g.id)).toEqual({ groups: 1, ids: [ids[4]] })
  })

  test('a group where everything is rejected still keeps one photo', () => {
    const { db, ids } = setup()
    setDecision(db, [ids[3], ids[4]], 'reject')
    const plan = keepBestPlan(db)
    expect(plan.ids.filter((i) => i === ids[3] || i === ids[4])).toHaveLength(1)
  })

  test('groups fully decided as keep contribute nothing; missing photos are skipped', () => {
    const { db, ids } = setup()
    setDecision(db, [ids[4]], 'keep')
    db.prepare("UPDATE media SET status = 'missing' WHERE id = ?").run(ids[2])
    expect(keepBestPlan(db)).toEqual({ groups: 1, ids: [ids[1]] })
  })

  test('when the best photo is missing from disk, the top-ranked present photo is kept', () => {
    const { db, ids } = setup()
    db.prepare("UPDATE media SET status = 'missing' WHERE id = ?").run(ids[0])
    expect(keepBestPlan(db).ids).toEqual([ids[2], ids[4]])
  })

  test('with the best photo missing, a rejected photo is not the one kept', () => {
    const { db, ids } = setup()
    db.prepare("UPDATE media SET status = 'missing' WHERE id = ?").run(ids[0])
    setDecision(db, [ids[1]], 'reject')
    db.prepare('UPDATE group_best SET media_id = ? WHERE media_id = ? OR media_id = ?').run(ids[0], ids[1], ids[2]) // engine's pick, now gone
    expect(keepBestPlan(db).ids).toEqual([ids[1], ids[4]])
  })

  test('a group left with one present photo is ignored', () => {
    const { db, ids } = setup()
    db.prepare("UPDATE media SET status = 'missing' WHERE id = ?").run(ids[4])
    expect(keepBestPlan(db)).toEqual({ groups: 1, ids: [ids[1], ids[2]] })
  })
})
