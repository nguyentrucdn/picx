import type { Db } from '../db/db'

const KEEP = 20

/** Content-search results, so the library's queries can page through them. Per connection; gone when picx quits. */
export function ensureHits(db: Db): void {
  db.exec(
    'CREATE TEMP TABLE IF NOT EXISTS search_hits (token INTEGER NOT NULL, media_id INTEGER NOT NULL, score REAL NOT NULL, PRIMARY KEY (token, media_id)) WITHOUT ROWID'
  )
}

const last = new WeakMap<Db, number>()

/** Keep a search result ([photo, score] pairs); returns its token for MediaQuery.search. */
export function saveHits(db: Db, hits: [number, number][]): number {
  ensureHits(db)
  const token = (last.get(db) ?? 0) + 1
  last.set(db, token)
  db.exec('SAVEPOINT hits')
  try {
    const ins = db.prepare('INSERT OR IGNORE INTO temp.search_hits (token, media_id, score) VALUES (?, ?, ?)')
    for (const [id, score] of hits) ins.run(token, id, score)
    db.prepare('DELETE FROM temp.search_hits WHERE token <= ?').run(token - KEEP)
  } finally {
    db.exec('RELEASE hits')
  }
  return token
}
