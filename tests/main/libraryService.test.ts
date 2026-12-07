import { join } from 'path'
import { afterEach, describe, expect, test } from 'vitest'
import { USER_ERRORS } from '../../src/shared/api'
import { listFolders } from '../../src/main/library/folders'
import { LibraryService } from '../../src/main/libraryService'
import { makeJpeg, tmpDir } from '../fixtures/make'
import { memDb } from '../helpers/db'

let svc: LibraryService | undefined
afterEach(async () => {
  await svc?.close()
  svc = undefined
})

describe('LibraryService.addFolderPath', () => {
  test('rejects a file (e.g. a photo dropped on the window) instead of adding it as a folder', async () => {
    const d = await tmpDir()
    const file = await makeJpeg(join(d, 'photo.jpg'))
    const db = memDb()
    svc = new LibraryService(db, d, null)
    await expect(svc.addFolderPath(file)).rejects.toThrow(USER_ERRORS.notAFolder)
    await expect(svc.addFolderPath(join(d, 'does-not-exist'))).rejects.toThrow(USER_ERRORS.notAFolder)
    expect(listFolders(db)).toEqual([])
  })

  test('accepts a real directory', async () => {
    const d = await tmpDir()
    const db = memDb()
    svc = new LibraryService(db, await tmpDir(), null)
    const f = await svc.addFolderPath(d)
    expect(listFolders(db).map((x) => x.id)).toEqual([f.id])
  })
})
