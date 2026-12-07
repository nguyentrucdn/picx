import { join } from 'path'
import { describe, expect, test } from 'vitest'
import { addFolder } from '../../src/main/library/folders'
import { resolveMediaUrl, ProbeTokens } from '../../src/main/mediaUrl'
import { previewPath, thumbPath } from '../../src/main/paths'
import { insert, memDb } from '../helpers/db'

function setup() {
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  return { db, fid: folder.id }
}

describe('resolveMediaUrl', () => {
  test('thumb, preview and original resolve by id', () => {
    const { db, fid } = setup()
    const id = insert(db, fid, { path: '/lib/ảnh đẹp 📷/IMG 1.jpg', contentHash: 'abcd1234' })
    expect(resolveMediaUrl(db, '/ud', `picx://thumb/${id}`)).toEqual({ file: thumbPath('/ud', 'abcd1234'), mime: 'image/webp' })
    expect(resolveMediaUrl(db, '/ud', `picx://preview/${id}`)).toEqual({ file: previewPath('/ud', 'abcd1234'), mime: 'image/jpeg' })
    expect(resolveMediaUrl(db, '/ud', `picx://original/${id}`)).toEqual({ file: '/lib/ảnh đẹp 📷/IMG 1.jpg', mime: 'image/jpeg' })
  })

  test('windows-style paths pass through untouched', () => {
    const { db, fid } = setup()
    const id = insert(db, fid, { path: 'C:\\ảnh đẹp 📷\\clip 1.MP4', kind: 'video' })
    expect(resolveMediaUrl(db, '/ud', `picx://original/${id}`)).toEqual({ file: 'C:\\ảnh đẹp 📷\\clip 1.MP4', mime: 'video/mp4' })
  })

  test('unknown ids, bad ids, unknown hosts and traversal attempts are rejected', () => {
    const { db } = setup()
    expect(resolveMediaUrl(db, '/ud', 'picx://thumb/999')).toBeNull()
    expect(resolveMediaUrl(db, '/ud', 'picx://original/abc')).toBeNull()
    expect(resolveMediaUrl(db, '/ud', 'picx://original/1.5')).toBeNull()
    expect(resolveMediaUrl(db, '/ud', 'picx://../etc/passwd')).toBeNull()
    expect(resolveMediaUrl(db, '/ud', 'picx://file/etc/passwd')).toBeNull()
    expect(resolveMediaUrl(db, '/ud', 'not a url')).toBeNull()
  })

  test('probe tokens map to a path once registered and stop after release', () => {
    const { db } = setup()
    const tokens = new ProbeTokens()
    const t = tokens.register(join('/lib', 'v.mov'))
    expect(t).toMatch(/^[0-9a-f-]{36}$/)
    expect(resolveMediaUrl(db, '/ud', `picx://probe/${t}`, tokens)).toEqual({ file: join('/lib', 'v.mov'), mime: 'video/quicktime' })
    tokens.release(t)
    expect(resolveMediaUrl(db, '/ud', `picx://probe/${t}`, tokens)).toBeNull()
  })
})

describe('edited media and full resolution', () => {
  test('thumb and preview prefer the edited derivative, with the original as fallback', async () => {
    const { saveEdits } = await import('../../src/main/library/edits')
    const { editedThumbPath } = await import('../../src/main/paths')
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id, { contentHash: 'abcd1234' })
    const v = saveEdits(db, id, { exposure: 1 } as never)
    const r = resolveMediaUrl(db, '/ud', `picx://thumb/${id}`)!
    expect(r.file).toBe(editedThumbPath('/ud', 'abcd1234', v))
    expect(r.fallback).toEqual({ file: thumbPath('/ud', 'abcd1234'), mime: 'image/webp' })
  })

  test('fullres serves browser formats directly and other formats through a generated JPEG', () => {
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const jpg = insert(db, folder.id, { path: '/lib/a.jpg' })
    const heic = insert(db, folder.id, { path: '/lib/b.heic', contentHash: 'ffee0011' })
    expect(resolveMediaUrl(db, '/ud', `picx://fullres/${jpg}`)).toEqual({ file: '/lib/a.jpg', mime: 'image/jpeg' })
    expect(resolveMediaUrl(db, '/ud', `picx://fullres/${heic}`)).toEqual({
      file: join('/ud', 'cache', 'fullres', 'ff', 'ffee0011.jpg'),
      mime: 'image/jpeg',
      generateFrom: '/lib/b.heic'
    })
  })
})

describe('unedited preview for the editor', () => {
  test('?edited=0 serves the original preview even when edits exist', async () => {
    const { saveEdits } = await import('../../src/main/library/edits')
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const id = insert(db, folder.id, { contentHash: 'abcd1234' })
    saveEdits(db, id, { exposure: 1 } as never)
    expect(resolveMediaUrl(db, '/ud', `picx://preview/${id}?edited=0`)).toEqual({ file: previewPath('/ud', 'abcd1234'), mime: 'image/jpeg' })
  })
})
