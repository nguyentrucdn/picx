import { createHash, randomBytes } from 'crypto'
import { createServer, type Server } from 'http'
import { existsSync, readdirSync } from 'fs'
import { mkdir, mkdtemp, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, test } from 'vitest'
import { addFolder } from '../../src/main/library/folders'
import { saveEdits } from '../../src/main/library/edits'
import { CatalogSource } from '../../src/main/models/catalog'
import { ModelStore } from '../../src/main/models/store'
import { insert, memDb } from '../helpers/db'

const BODY = randomBytes(300_000)
const SHA = createHash('sha256').update(BODY).digest('hex')

let servers: Server[] = []
afterEach(() => {
  servers.forEach((s) => s.close())
  servers = []
})

/** /good, /redirect (→ /good), /slow (dribbles forever), /long (more than `bytes`). */
async function serve(): Promise<string> {
  const s = createServer((req, res) => {
    if (req.url === '/redirect') return void res.writeHead(302, { location: '/good' }).end()
    if (req.url === '/good') return void res.end(BODY)
    if (req.url === '/long') return void res.end(Buffer.concat([BODY, BODY]))
    if (req.url === '/slow') {
      res.write(BODY.subarray(0, 1000))
      const t = setInterval(() => res.write(BODY.subarray(0, 10)), 50)
      res.on('close', () => clearInterval(t))
      return
    }
    res.writeHead(404).end()
  })
  servers.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`
}

const entry = (id: string, path: string, sha = SHA) => ({
  id, group: 'Paintings', name: id, use: 'style', url: `https://models.test${path}`, bytes: BODY.length, sha256: sha,
  licence: 'BSD-3', licenceUrl: 'https://example.com/l', sourceUrl: 'https://example.com/s', sample: `${id}.jpg`,
  recipe: { layout: 'nchw', range: '0..255', channels: 'rgb', multiple: 4, fixed: null, maxSide: 512 }
})

async function setup(models: ReturnType<typeof entry>[]) {
  const base = await serve()
  const root = await mkdtemp(join(tmpdir(), 'picx-store-'))
  const bundled = join(root, 'bundled')
  await mkdir(bundled, { recursive: true })
  await writeFile(join(bundled, 'catalog.json'), JSON.stringify({ version: 1, models }))
  const dir = join(root, 'models')
  const styledCache = join(root, 'cache', 'styled')
  const catalog = new CatalogSource({ bundled, dir, remote: null })
  const testFetch: typeof fetch = (url, init) => fetch(String(url).replace('https://models.test', base), init)
  const store = new ModelStore({ dir, catalog, styledCache, fetch: testFetch })
  return { store, dir, styledCache, catalog }
}

const state = (s: ModelStore, id: string) => s.list().find((m) => m.entry.id === id)?.state

describe('ModelStore', () => {
  test('downloads, follows a redirect, checks sha256, and becomes ready', async () => {
    const { store, dir } = await setup([entry('paint-a', '/redirect')])
    expect(state(store, 'paint-a')).toEqual({ kind: 'absent' })
    const changes: string[] = []
    store.on('change', () => changes.push(state(store, 'paint-a')!.kind))
    await store.add('paint-a')
    expect(state(store, 'paint-a')).toEqual({ kind: 'ready' })
    expect(store.file('paint-a')).toBe(join(dir, 'paint-a.onnx'))
    expect(readdirSync(dir).filter((f) => f.endsWith('.part'))).toEqual([])
    expect(changes).toContain('downloading')
    expect(changes.at(-1)).toBe('ready')
  })

  test('a model with a second file is ready only when both are downloaded; delete takes both', async () => {
    const two = {
      ...entry('reader', '/good'),
      use: 'text',
      extra: { url: 'https://models.test/redirect', bytes: BODY.length, sha256: SHA }
    }
    const bad = { ...two, id: 'reader-bad', extra: { ...two.extra, sha256: 'd'.repeat(64) } }
    const { store, dir } = await setup([two, bad] as never)
    await store.add('reader')
    expect(state(store, 'reader')).toEqual({ kind: 'ready' })
    expect(store.file('reader')).toBe(join(dir, 'reader.onnx'))
    expect(store.extraFile('reader')).toBe(join(dir, 'reader.2.onnx'))
    // the second file failing its check: not ready, and no half-checked file kept
    await store.add('reader-bad')
    expect(state(store, 'reader-bad')).toMatchObject({ kind: 'failed' })
    expect(store.file('reader-bad')).toBeNull()
    expect(existsSync(join(dir, 'reader-bad.2.onnx'))).toBe(false)
    // listed once, not once per file
    expect(store.list().filter((m) => m.entry.id.startsWith('reader'))).toHaveLength(2)
    await store.remove('reader')
    expect(existsSync(join(dir, 'reader.onnx')) || existsSync(join(dir, 'reader.2.onnx'))).toBe(false)
  })

  test('wrong sha256 fails and leaves no file', async () => {
    const { store, dir } = await setup([entry('paint-a', '/good', 'c'.repeat(64))])
    await store.add('paint-a')
    const s = state(store, 'paint-a')
    expect(s?.kind).toBe('failed')
    expect(s?.kind === 'failed' && s.reason).toMatch(/check/i)
    expect(store.file('paint-a')).toBeNull()
    expect(readdirSync(dir).filter((f) => f.startsWith('paint-a'))).toEqual([])
  })

  test('wrong size fails early', async () => {
    const { store, dir } = await setup([entry('paint-a', '/long')])
    await store.add('paint-a')
    expect(state(store, 'paint-a')?.kind).toBe('failed')
    expect(readdirSync(dir).filter((f) => f.startsWith('paint-a'))).toEqual([])
  })

  test('remove during download cancels and leaves nothing', async () => {
    const { store, dir } = await setup([entry('paint-a', '/slow')])
    const adding = store.add('paint-a')
    await new Promise((r) => setTimeout(r, 200))
    expect(state(store, 'paint-a')?.kind).toBe('downloading')
    await store.remove('paint-a')
    await adding
    expect(state(store, 'paint-a')).toEqual({ kind: 'absent' })
    expect(readdirSync(dir).filter((f) => f.startsWith('paint-a'))).toEqual([])
  })

  test('adding twice downloads once', async () => {
    const { store } = await setup([entry('paint-a', '/good')])
    await Promise.all([store.add('paint-a'), store.add('paint-a')])
    expect(state(store, 'paint-a')).toEqual({ kind: 'ready' })
  })

  test('remove deletes the model and its styled pictures only', async () => {
    const { store, styledCache } = await setup([entry('paint-a', '/good'), entry('paint-b', '/good')])
    await store.add('paint-a')
    await mkdir(styledCache, { recursive: true })
    await writeFile(join(styledCache, '12-100-5-paint-a.png'), 'x')
    await writeFile(join(styledCache, '12-100-5-paint-b.png'), 'x')
    await store.remove('paint-a')
    expect(store.file('paint-a')).toBeNull()
    expect(readdirSync(styledCache)).toEqual(['12-100-5-paint-b.png'])
  })

  test('removing a model never touches styles whose names end like it', async () => {
    const { store, styledCache } = await setup([entry('hayao', '/good'), entry('anime-hayao', '/good')])
    await mkdir(styledCache, { recursive: true })
    await writeFile(join(styledCache, '12-100-5-anime-hayao.png'), 'x')
    await writeFile(join(styledCache, 'clip-0123456789abcdef-100-5-hayao-0123456789abcdef.png'), 'x')
    await store.remove('hayao')
    expect(readdirSync(styledCache)).toEqual(['12-100-5-anime-hayao.png'])
  })

  test('a ready model no longer in the catalog is listed with listed: false and can be removed', async () => {
    const { store, dir } = await setup([])
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'old-style.onnx'), 'x')
    const m = store.list().find((x) => x.entry.id === 'old-style')
    expect(m?.listed).toBe(false)
    expect(m?.state).toEqual({ kind: 'ready' })
    await store.remove('old-style')
    expect(existsSync(join(dir, 'old-style.onnx'))).toBe(false)
    expect(store.list()).toEqual([])
  })

  test('unknown ids are refused', async () => {
    const { store } = await setup([])
    await expect(store.add('nope')).rejects.toThrow()
    await expect(store.remove('../../etc')).rejects.toThrow()
  })

  test('usage counts photos whose edits use the style', async () => {
    const { store } = await setup([entry('paint-a', '/good')])
    const db = memDb()
    const { folder } = addFolder(db, '/lib')
    const a = insert(db, folder.id, {})
    const b = insert(db, folder.id, {})
    const c = insert(db, folder.id, {})
    saveEdits(db, a, { style: { id: 'paint-a', strength: 50 } })
    saveEdits(db, b, { style: { id: 'paint-a', strength: 100 }, exposure: 1 })
    saveEdits(db, c, { style: { id: 'fx-oil', strength: 100 } })
    expect(store.usage(db, 'paint-a')).toBe(2)
  })
})
