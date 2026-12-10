import { createServer, type Server } from 'http'
import { mkdtemp, mkdir, readFile, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, test } from 'vitest'
import { CatalogSource } from '../../src/main/models/catalog'

const entry = (id: string) => ({
  id, group: 'Anime films', name: id, use: 'style', url: `https://example.com/${id}.onnx`, bytes: 10, sha256: 'b'.repeat(64),
  licence: 'MIT', licenceUrl: 'https://example.com/l', sourceUrl: 'https://example.com/s', sample: `${id}.jpg`,
  recipe: { layout: 'nchw', range: '0..1', channels: 'rgb', multiple: 4, fixed: null, maxSide: 512 }
})
const cat = (updated: string, ...ids: string[]) => ({ version: 1, updated, models: ids.map(entry) })

let servers: Server[] = []
afterEach(() => {
  servers.forEach((s) => s.close())
  servers = []
})

/** Serves `routes` (path → body, or 'hang'); returns the catalog URL. */
async function serve(routes: Record<string, string | Buffer | 'hang'>): Promise<string> {
  const s = createServer((req, res) => {
    const body = routes[req.url ?? '']
    if (body === 'hang') return
    if (body === undefined) return void res.writeHead(404).end()
    res.end(body)
  })
  servers.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const { port } = s.address() as { port: number }
  return `http://127.0.0.1:${port}/models/catalog.json`
}

async function dirs(bundled = cat('2026-12-01', 'bundled-one')) {
  const root = await mkdtemp(join(tmpdir(), 'picx-cat-'))
  const b = join(root, 'bundled')
  await mkdir(join(b, 'samples'), { recursive: true })
  await writeFile(join(b, 'catalog.json'), JSON.stringify(bundled))
  await writeFile(join(b, 'samples', 'bundled-one.jpg'), 'jpg')
  return { bundled: b, dir: join(root, 'models') }
}

describe('CatalogSource', () => {
  test('uses the bundled catalog before any refresh', async () => {
    const d = await dirs()
    const c = new CatalogSource({ ...d, remote: null })
    expect(c.current().models.map((m) => m.id)).toEqual(['bundled-one'])
    expect(c.samplePath('bundled-one')).toBe(join(d.bundled, 'samples', 'bundled-one.jpg'))
  })

  test('refresh stores a good remote catalog and current() returns it after restart', async () => {
    const d = await dirs()
    const remote = await serve({
      '/models/catalog.json': JSON.stringify(cat('2026-12-05', 'remote-one')),
      '/models/samples/remote-one.jpg': 'remote jpg'
    })
    const c = new CatalogSource({ ...d, remote })
    expect((await c.refresh()).models.map((m) => m.id)).toEqual(['remote-one'])
    expect(await readFile(join(d.dir, 'samples', 'remote-one.jpg'), 'utf8')).toBe('remote jpg')
    const again = new CatalogSource({ ...d, remote: null })
    expect(again.current().models.map((m) => m.id)).toEqual(['remote-one'])
    expect(again.samplePath('remote-one')).toBe(join(d.dir, 'samples', 'remote-one.jpg'))
  })

  test('falls back when the remote hangs', async () => {
    const d = await dirs()
    const remote = await serve({ '/models/catalog.json': 'hang' })
    const c = new CatalogSource({ ...d, remote, timeoutMs: 300 })
    const t = Date.now()
    expect((await c.refresh()).models.map((m) => m.id)).toEqual(['bundled-one'])
    expect(Date.now() - t).toBeLessThan(1000)
  })

  test('ignores a malformed remote', async () => {
    const d = await dirs()
    const good = await serve({ '/models/catalog.json': JSON.stringify(cat('2026-12-05', 'remote-one')) })
    await new CatalogSource({ ...d, remote: good }).refresh()
    const bad = await serve({ '/models/catalog.json': '<html>oops</html>' })
    const c = new CatalogSource({ ...d, remote: bad })
    expect((await c.refresh()).models.map((m) => m.id)).toEqual(['remote-one'])
    expect(JSON.parse(await readFile(join(d.dir, 'catalog.json'), 'utf8')).models[0].id).toBe('remote-one')
  })

  test('newer bundled catalog wins over an older stored one', async () => {
    const d = await dirs(cat('2027-01-01', 'bundled-new'))
    await mkdir(d.dir, { recursive: true })
    await writeFile(join(d.dir, 'catalog.json'), JSON.stringify(cat('2026-12-05', 'stored-old')))
    expect(new CatalogSource({ ...d, remote: null }).current().models.map((m) => m.id)).toEqual(['bundled-new'])
  })

  test('a sample missing everywhere is null, and odd ids never reach the disk', async () => {
    const d = await dirs()
    const c = new CatalogSource({ ...d, remote: null })
    expect(c.samplePath('nope')).toBeNull()
    expect(c.samplePath('../catalog')).toBeNull()
    expect(existsSync(d.dir)).toBe(false)
  })
})
