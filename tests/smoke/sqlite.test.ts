import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'

test('node:sqlite stores and reads a row', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)')
  db.prepare('INSERT INTO t (name) VALUES (?)').run('hello')
  expect(db.prepare('SELECT name FROM t').get()).toEqual({ name: 'hello' })
})
