import { join } from 'path'
import { describe, expect, test, vi } from 'vitest'
import { addFolder } from '../../src/main/library/folders'
import { getById, setThumbState } from '../../src/main/library/media'
import { ThumbQueue } from '../../src/main/thumbs/queue'
import { renderThumbAndPreview } from '../../src/main/thumbs/render'
import { makeFile, makeJpeg, tmpDir } from '../fixtures/make'
import { insert, memDb } from '../helpers/db'

async function setup() {
  const d = await tmpDir()
  const db = memDb()
  const { folder } = addFolder(db, d)
  const ids: number[] = []
  for (let i = 0; i < 9; i++) {
    const p = await makeJpeg(join(d, `p${i}.jpg`), { color: `#00${i}0${i}0` })
    ids.push(insert(db, folder.id, { path: p, contentHash: `h${i}aaaa` }))
  }
  const bad = await makeFile(join(d, 'bad.jpg'), '')
  const badId = insert(db, folder.id, { path: bad, contentHash: 'badbad' })
  return { d, db, ids, badId }
}

describe('ThumbQueue', () => {
  test('renders pending photos; a broken file fails without stopping the queue', async () => {
    const { d, db, ids, badId } = await setup()
    const q = new ThumbQueue(db, d, { concurrency: 3 })
    const seen: string[] = []
    q.on('item', (_id: number, state: string) => seen.push(state))
    q.enqueuePending()
    await q.idle()
    expect(ids.map((id) => getById(db, id)!.thumbState)).toEqual(Array(9).fill('ready'))
    expect(getById(db, badId)!.thumbState).toBe('failed')
    expect(seen.filter((s) => s === 'ready')).toHaveLength(9)
  })

  test('identical copies are rendered once, not at the same time (Windows refuses, and their shared files are lost)', async () => {
    const { d, db, ids } = await setup()
    db.prepare("UPDATE media SET content_hash = 'same11' WHERE id IN (?, ?, ?)").run(ids[0], ids[1], ids[2])
    const render = vi.fn(renderThumbAndPreview)
    const q = new ThumbQueue(db, d, { concurrency: 4, render })
    q.enqueuePending()
    await q.idle()
    expect(ids.map((id) => getById(db, id)!.thumbState)).toEqual(Array(9).fill('ready'))
    expect(render.mock.calls.filter((c) => c[2] === 'same11')).toHaveLength(1)
  })

  test('items whose cache files already exist are not rendered again', async () => {
    const { d, db, ids } = await setup()
    const first = new ThumbQueue(db, d, {})
    first.enqueuePending()
    await first.idle()
    for (const id of ids) setThumbState(db, id, 'pending')
    const render = vi.fn(renderThumbAndPreview)
    const second = new ThumbQueue(db, d, { render })
    second.enqueuePending()
    await second.idle()
    expect(render).not.toHaveBeenCalled()
    expect(ids.map((id) => getById(db, id)!.thumbState)).toEqual(Array(9).fill('ready'))
  })

  test('videos go to the video renderer', async () => {
    const d = await tmpDir()
    const db = memDb()
    const { folder } = addFolder(db, d)
    const v = insert(db, folder.id, { kind: 'video', path: join(d, 'v.mp4'), contentHash: 'vvvv' })
    const renderVideo = vi.fn(async () => 'unsupported' as const)
    const q = new ThumbQueue(db, d, { renderVideo })
    q.enqueuePending()
    await q.idle()
    expect(renderVideo).toHaveBeenCalledOnce()
    expect(getById(db, v)!.thumbState).toBe('unsupported')
  })

  test('idle resolves immediately when there is nothing to do', async () => {
    const q = new ThumbQueue(memDb(), await tmpDir(), {})
    await expect(q.idle()).resolves.toBeUndefined()
  })
})
