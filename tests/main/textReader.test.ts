import { mkdir, mkdtemp, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, test } from 'vitest'
import { addFolder } from '../../src/main/library/folders'
import { listMedia } from '../../src/main/library/media'
import { CatalogSource } from '../../src/main/models/catalog'
import { ModelStore } from '../../src/main/models/store'
import { TextReader } from '../../src/main/textReader'
import { insert, memDb } from '../helpers/db'

const entry = {
  id: 'reader',
  group: 'Finding photos',
  name: 'Read text',
  use: 'text',
  url: 'https://models.test/det.onnx',
  bytes: 5,
  sha256: 'a'.repeat(64),
  extra: { url: 'https://models.test/rec.onnx', bytes: 5, sha256: 'b'.repeat(64) },
  licence: 'Apache-2.0',
  licenceUrl: 'https://example.com/l',
  sourceUrl: 'https://example.com/s',
  sample: 'reader.jpg',
  recipe: {
    layout: 'nchw',
    range: '0..1',
    channels: 'bgr',
    multiple: 32,
    fixed: null,
    maxSide: 960,
    charset: 'abc'
  }
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
async function setup(
  withModel = true,
  words: Record<string, string> = {},
  boxes: Record<string, number[][]> = {}
) {
  const root = await mkdtemp(join(tmpdir(), 'picx-text-'))
  await mkdir(join(root, 'bundled'))
  await writeFile(
    join(root, 'bundled', 'catalog.json'),
    JSON.stringify({ version: 1, models: [entry] })
  )
  const dir = join(root, 'models')
  await mkdir(dir)
  if (withModel) {
    await writeFile(join(dir, 'reader.onnx'), 'det')
    await writeFile(join(dir, 'reader.2.onnx'), 'rec')
  }
  const catalog = new CatalogSource({ bundled: join(root, 'bundled'), dir, remote: null })
  const store = new ModelStore({ dir, catalog, styledCache: join(root, 'styled') })
  const db = memDb()
  const { folder } = addFolder(db, '/lib')
  const a = insert(db, folder.id, {
    name: 'a.jpg',
    path: '/lib/a.jpg',
    takenAt: 2,
    contentHash: 'ha'
  })
  const b = insert(db, folder.id, {
    name: 'b.jpg',
    path: '/lib/b.jpg',
    takenAt: 1,
    contentHash: 'hb'
  })
  insert(db, folder.id, { name: 'v.mov', path: '/lib/v.mov', kind: 'video', takenAt: 3 })
  const calls: Record<string, unknown>[] = []
  const reader = new TextReader({
    db,
    store,
    catalog,
    engine: {
      call: async (method, p) => {
        calls.push({ method, ...p })
        const w = words[String(p.photo)]
        if (w === 'BROKEN') throw new Error('cannot identify image file')
        const lines = (boxes[String(p.photo)] ?? []).map((box) => ({
          text: w ?? '',
          score: 0.9,
          box
        }))
        return { text: w ?? '', lines }
      }
    },
    source: async (id) => `/files/${id}.jpg`,
    enabled: () => true
  })
  const finished = (): Promise<void> =>
    new Promise<void>((r) =>
      reader.on('progress', () => !(reader as never as { running: boolean }).running && r())
    )
  return { db, reader, calls, a, b, finished }
}

describe('TextReader', () => {
  test('reads every photo once, newest first, with both model files; search finds the words', async () => {
    const { db, reader, calls, a, b, finished } = await setup(true, {
      '/files/1.jpg': 'OPEN 24 Hours',
      '/files/2.jpg': 'BROKEN'
    })
    expect(reader.unread()).toBe(2)
    reader.kick()
    await finished()
    expect(calls.map((c) => c.photo)).toEqual([`/files/${a}.jpg`, `/files/${b}.jpg`])
    expect(calls[0]).toMatchObject({ method: 'read_text', recipe: { charset: 'abc' } })
    expect(String(calls[0].model)).toMatch(/reader\.onnx$/)
    expect(String(calls[0].reader)).toMatch(/reader\.2\.onnx$/)
    expect(reader.unread()).toBe(0) // the broken one counts as read (no words), not tried forever
    expect(listMedia(db, { sort: 'taken_desc', text: '24 hours' }, 0, 10).map((m) => m.id)).toEqual(
      [a]
    )
    // a changed photo is read again
    db.prepare("UPDATE media SET content_hash = 'new' WHERE id = ?").run(b)
    expect(reader.unread()).toBe(1)
  })

  test('without the model nothing is read and nothing counts as unread', async () => {
    const { reader, calls, finished } = await setup(false)
    expect(reader.unread()).toBe(0)
    reader.kick()
    await finished()
    expect(calls).toEqual([])
  })

  test('boxes are stored with the text', async () => {
    const { db, reader, a, finished } = await setup(
      true,
      { '/files/1.jpg': 'Hello' },
      { '/files/1.jpg': [[0.1, 0.8, 0.3, 0.05]] }
    )
    reader.kick()
    await finished()
    const row = db.prepare('SELECT boxes FROM photo_text WHERE media_id = ?').get(a) as {
      boxes: string
    }
    expect(JSON.parse(row.boxes)).toEqual([{ x: 0.1, y: 0.8, w: 0.3, h: 0.05 }])
  })

  test('readBoxes reads a photo read before boxes were kept, once', async () => {
    const { db, reader, calls, a } = await setup(
      true,
      { '/files/1.jpg': 'Hello' },
      { '/files/1.jpg': [[0.1, 0.8, 0.3, 0.05]] }
    )
    db.prepare(
      "INSERT INTO photo_text (media_id, content_hash, text, read_at) VALUES (?, 'ha', 'hello', 1)"
    ).run(a)
    expect(await reader.readBoxes(a)).toEqual([{ x: 0.1, y: 0.8, w: 0.3, h: 0.05 }])
    expect(calls).toHaveLength(1)
    expect(await reader.readBoxes(a)).toEqual([{ x: 0.1, y: 0.8, w: 0.3, h: 0.05 }])
    expect(calls).toHaveLength(1)
  })

  test('readBoxes reads an unread photo at once; nothing found is an empty list', async () => {
    const { reader, calls, b } = await setup(true)
    expect(await reader.readBoxes(b)).toEqual([])
    expect(calls).toHaveLength(1)
  })

  test('readBoxes is null without the text model', async () => {
    const { reader, a } = await setup(false)
    expect(await reader.readBoxes(a)).toBeNull()
  })

  test('readBoxes: a photo the reader fails on is not taken for one without text', async () => {
    const { db, reader, a } = await setup(true, { '/files/1.jpg': 'BROKEN' })
    expect(await reader.readBoxes(a)).toBeNull()
    expect(db.prepare('SELECT count(*) AS n FROM photo_text WHERE media_id = ?').get(a)).toEqual({
      n: 0
    })
  })
})
