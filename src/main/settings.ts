import type { AppSettings, Strictness } from '@shared/types'
import type { Db } from './db/db'
import { findPeopleOn } from './library/people'
import { getStrictness, setStrictness } from './library/groups'

const BOOLS = {
  autoAnalysis: { key: 'auto_analysis', def: true },
  checkUpdates: { key: 'check_updates', def: true },
  crashReports: { key: 'crash_reports', def: false },
  keepClipboard: { key: 'keep_clipboard', def: false }
} as const
type BoolSetting = keyof typeof BOOLS
const STRICTNESS: Strictness[] = ['strict', 'normal', 'loose']

function readBool(db: Db, name: BoolSetting): boolean {
  const { key, def } = BOOLS[name]
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  return r?.value === '1' ? true : r?.value === '0' ? false : def
}

/** All user settings; anything missing or malformed reads as its default. */
export function getSettings(db: Db): AppSettings {
  return {
    autoAnalysis: readBool(db, 'autoAnalysis'),
    groupingStrictness: getStrictness(db),
    checkUpdates: readBool(db, 'checkUpdates'),
    crashReports: readBool(db, 'crashReports'),
    findPeople: findPeopleOn(db),
    keepClipboard: readBool(db, 'keepClipboard')
  }
}

/** Apply the valid fields of `patch` (unknown keys and wrongly typed values are ignored). */
export function updateSettings(db: Db, patch: Partial<AppSettings>): AppSettings {
  const p = (patch ?? {}) as Record<string, unknown>
  const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  for (const name of Object.keys(BOOLS) as BoolSetting[]) {
    if (typeof p[name] === 'boolean') put.run(BOOLS[name].key, p[name] ? '1' : '0')
  }
  if (typeof p.groupingStrictness === 'string' && STRICTNESS.includes(p.groupingStrictness as Strictness))
    setStrictness(db, p.groupingStrictness as Strictness)
  return getSettings(db)
}
