import { join } from 'path'
import { expect, test } from 'vitest'
import { openDb } from '../../src/main/db/db'
import { DEFAULT_EDITS, lookOf } from '../../src/shared/edits'
import { listPresets, savePresets } from '../../src/main/library/presets'
import { tmpDir } from '../fixtures/make'

test('own presets are kept; a name is used once; nonsense is dropped', async () => {
  const db = openDb(join(await tmpDir(), 'l.db'))
  expect(listPresets(db)).toEqual([])
  const look = { ...lookOf(DEFAULT_EDITS), exposure: 1 }
  savePresets(db, [{ name: ' Film ', look: { ...look, exposure: 99, crop: 1 } }, { name: 'film', look }, { name: '' }, null, 5])
  expect(listPresets(db)).toEqual([{ name: 'film', look }])
  db.prepare("UPDATE settings SET value = 'junk' WHERE key = 'edit_presets'").run()
  expect(listPresets(db)).toEqual([])
  db.close()
})
