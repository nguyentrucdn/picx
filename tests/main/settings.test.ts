import { describe, expect, test } from 'vitest'
import { getSettings, updateSettings } from '../../src/main/settings'
import { memDb } from '../helpers/db'

describe('settings', () => {
  test('defaults', () => {
    expect(getSettings(memDb())).toEqual({ autoAnalysis: true, groupingStrictness: 'normal', checkUpdates: true, crashReports: false, findPeople: false, keepClipboard: false })
  })

  test('round-trip and partial updates', () => {
    const db = memDb()
    expect(updateSettings(db, { checkUpdates: false, crashReports: true, findPeople: false, keepClipboard: false })).toMatchObject({ checkUpdates: false, crashReports: true })
    updateSettings(db, { groupingStrictness: 'strict', autoAnalysis: false })
    expect(getSettings(db)).toEqual({ autoAnalysis: false, groupingStrictness: 'strict', checkUpdates: false, crashReports: true, findPeople: false, keepClipboard: false })
  })

  test('malformed stored values fall back to defaults', () => {
    const db = memDb()
    const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
    put.run('check_updates', 'maybe')
    put.run('crash_reports', '')
    put.run('grouping_strictness', 'extreme')
    expect(getSettings(db)).toEqual({ autoAnalysis: true, groupingStrictness: 'normal', checkUpdates: true, crashReports: false, findPeople: false, keepClipboard: false })
  })

  test('unknown keys and wrongly typed values in a patch are ignored', () => {
    const db = memDb()
    updateSettings(db, { bogus: 1, checkUpdates: 'no', groupingStrictness: 'extreme' } as never)
    expect(getSettings(db)).toEqual({ autoAnalysis: true, groupingStrictness: 'normal', checkUpdates: true, crashReports: false, findPeople: false, keepClipboard: false })
    expect(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'bogus'").get()).toEqual({ n: 0 })
  })
})
