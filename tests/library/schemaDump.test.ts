import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { expect, test } from 'vitest'
import { openDb } from '../../src/main/db/db'

const FIXTURE = join(__dirname, '../../engine/tests/fixtures/schema.sql')

/** The Python engine's tests build their DB from this dump; keep it identical to the app schema. */
export function dumpSchema(): string {
  const db = openDb(':memory:')
  const rows = db
    .prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid")
    .all() as { sql: string }[]
  const { user_version: v } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  return `${rows.map((r) => r.sql + ';').join('\n')}\nPRAGMA user_version = ${v};\n`
}

test('engine schema fixture matches the app schema (UPDATE_SCHEMA=1 to rewrite)', () => {
  const current = dumpSchema()
  if (process.env.UPDATE_SCHEMA) writeFileSync(FIXTURE, current)
  expect(readFileSync(FIXTURE, 'utf8')).toBe(current)
})

test('schema v3 has the phase 2 tables', () => {
  const sql = dumpSchema()
  for (const t of ['analysis', 'groups', 'group_members', 'review_decisions', 'group_constraints', 'settings']) {
    expect(sql).toContain(`CREATE TABLE ${t} (`)
  }
  expect(sql).toMatch(/PRAGMA user_version = [3-9];/)
})
