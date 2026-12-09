import { createHash } from 'crypto'
import { copyFile, readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { afterEach, describe, expect, test } from 'vitest'
import type { Db } from '../../src/main/db/db'
import { addFolder, listFolders } from '../../src/main/library/folders'
import { getByPath } from '../../src/main/library/media'
import { saveEdits } from '../../src/main/library/edits'
import { recordCopied, upsertPhone } from '../../src/main/phone/records'
import { isLocal, lanAddress, PhoneSync, type SyncItem } from '../../src/main/phone/sync'
import { scanFolder } from '../../src/main/scan/scanner'
import { makeJpeg, tmpDir } from '../fixtures/make'
import { memDb } from '../helpers/db'

// picx makes its own certificate
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

const open: PhoneSync[] = []
afterEach(async () => {
  for (const s of open.splice(0)) await s.stop()
})

async function setup(): Promise<{ db: Db; dir: string; tmp: string; sync: PhoneSync; scan(): Promise<void>; add(name: string, color: string): Promise<number>; base(): string }> {
  const db = memDb()
  const dir = await tmpDir()
  addFolder(db, dir)
  const tmp = await tmpDir()
  const sync = new PhoneSync({ db, tempDir: tmp, thumb: (hash) => join(tmp, `${hash}.webp`), address: () => '127.0.0.1', firstPort: 0 })
  open.push(sync)
  const scan = async (): Promise<void> => {
    for (const f of listFolders(db)) await scanFolder(db, f)
  }
  const add = async (name: string, color: string): Promise<number> => {
    await makeJpeg(join(dir, name), { color })
    await scan()
    return getByPath(db, join(dir, name))!.id
  }
  return { db, dir, tmp, sync, scan, add, base: () => sync.state().url! }
}

const listed = async (base: string): Promise<SyncItem[]> => ((await (await fetch(`${base}/list`)).json()) as { items: SyncItem[] }).items
const list = async (base: string): Promise<string[]> => (await listed(base)).map((i) => `${base}/item/${i.id}`)
const done = (base: string, ids: unknown): Promise<Response> => fetch(`${base}/done`, { method: 'POST', body: JSON.stringify(ids) })

describe('PhoneSync', () => {
  test('sends what is new in the chosen folders, once the phone says it is saved', async () => {
    const t = await setup()
    await t.add('old.jpg', '#111111')
    await t.sync.turnOn()
    t.sync.setFolder(t.dir, true)
    expect(await list(t.base())).toEqual([])
    await t.add('new photo.jpg', '#222222')
    const items = await list(t.base())
    expect(items).toHaveLength(1)
    const [item] = await listed(t.base())
    expect(item).toMatchObject({ name: 'new photo.jpg', type: 'image/jpeg', size: (await readFile(join(t.dir, 'new photo.jpg'))).length })
    expect(t.base()).toMatch(/^https:/)
    await done(t.base(), [item.id]) // never downloaded: not saved
    expect(await list(t.base())).toHaveLength(1)
    const r = await fetch(items[0])
    expect(r.headers.get('content-type')).toBe('image/jpeg')
    expect(Buffer.from(await r.arrayBuffer()).equals(await readFile(join(t.dir, 'new photo.jpg')))).toBe(true)
    expect(await list(t.base())).toHaveLength(1) // downloaded, but not known to be saved
    expect((await done(t.base(), [item.id])).status).toBe(200)
    expect(await list(t.base())).toEqual([])
    expect(t.sync.state()).toMatchObject({ waiting: 0, sent: 1 })
    expect((await fetch(items[0])).status).toBe(200) // can be saved again from the open page
  })

  test('can also send the photos that were already there', async () => {
    const t = await setup()
    await t.add('old.jpg', '#111111')
    await t.sync.turnOn()
    t.sync.setFolder(t.dir, true)
    expect(t.sync.state().existing).toBe(1)
    t.sync.sendExisting()
    expect(await list(t.base())).toHaveLength(1)
    expect(t.sync.state().existing).toBe(0)
  })

  test('one photo the folder already held can be sent on its own', async () => {
    const t = await setup()
    const a = await t.add('a.jpg', '#111111')
    await t.add('b.jpg', '#222222')
    await t.sync.turnOn()
    t.sync.setFolder(t.dir, true)
    t.sync.sendItem(a)
    expect(t.sync.state()).toMatchObject({ waiting: 1, existing: 1 })
  })

  test('nothing without the key, and nothing that is not waiting', async () => {
    const t = await setup()
    const old = await t.add('old.jpg', '#111111')
    await t.sync.turnOn()
    t.sync.setFolder(t.dir, true)
    const origin = new URL(t.base()).origin
    for (const p of ['/', '/list', '/wrong/list', `/wrong/item/${old}`, `/wrong/thumb/${old}`]) expect((await fetch(origin + p)).status).toBe(404)
    expect((await fetch(`${t.base()}/item/${old}`)).status).toBe(404)
    expect((await fetch(`${t.base()}/thumb/${old}`)).status).toBe(404)
    for (const bad of [{}, 'x', null]) expect((await done(t.base(), bad)).status).toBe(400)
    expect((await done(origin + '/wrong', [old])).status).toBe(404)
    expect((await fetch(`${t.base()}/list`, { method: 'POST' })).status).toBe(404)
    expect(await done(t.base(), 'x'.repeat(200_000)).then((r) => r.ok, () => false)).toBe(false) // refused, or cut off
  })

  test('a new code locks the old one out; turned off, nothing answers; both survive a restart', async () => {
    const t = await setup()
    await t.sync.turnOn()
    const before = t.base()
    t.sync.newCode()
    expect(t.base()).not.toBe(before)
    expect((await fetch(`${before}/list`)).status).toBe(404)
    const now = t.base()
    await t.sync.stop()
    const again = new PhoneSync({ db: t.db, tempDir: t.dir, thumb: () => null, address: () => '127.0.0.1', firstPort: 0 })
    open.push(again)
    await again.start()
    expect(again.state().url).toBe(now)
    await again.turnOff()
    await expect(fetch(`${now}/list`)).rejects.toThrow()
    expect(again.state()).toMatchObject({ on: false, url: null })
  })

  test('does not send back what came from a phone, rejected photos, or formats an iPhone can’t show', async () => {
    const t = await setup()
    await t.sync.turnOn()
    t.sync.setFolder(t.dir, true)
    await t.add('a.jpg', '#111111')
    const m = getByPath(t.db, join(t.dir, 'a.jpg'))!
    const phone = upsertPhone(t.db, 'S', 'iPhone')
    recordCopied(t.db, phone.id, 'k', { files: [], sha256: {}, mediaPath: m.path, state: 'copied', contentHash: m.contentHash, size: m.size })
    const b = await t.add('b.jpg', '#222222')
    t.db.prepare("UPDATE media SET flag = 'reject' WHERE id = ?").run(b)
    await writeFile(join(t.dir, 'c.mkv'), 'not really a video')
    await t.scan()
    expect(await list(t.base())).toEqual([])
    expect(t.sync.state().unsupported).toBe(1)
  })

  test('the same photo twice is sent once; one that keeps failing does not hold up the rest', async () => {
    const t = await setup()
    await t.sync.turnOn()
    t.sync.setFolder(t.dir, true)
    await t.add('a.jpg', '#111111')
    await copyFile(join(t.dir, 'a.jpg'), join(t.dir, 'a copy.jpg'))
    await t.scan()
    const [first] = await list(t.base())
    expect(await list(t.base())).toHaveLength(1)
    await (await fetch(first)).arrayBuffer()
    await t.add('b.jpg', '#222222')
    expect((await list(t.base()))[1]).toBe(first)
  })

  test('an edited photo waits for its finished copy', async () => {
    const t = await setup()
    await t.sync.turnOn()
    t.sync.setFolder(t.dir, true)
    const id = await t.add('a.jpg', '#111111')
    const version = saveEdits(t.db, id, { exposure: 0.5 })
    expect(version).toBeGreaterThan(0)
    expect(await list(t.base())).toEqual([])
    expect(t.sync.state()).toMatchObject({ toRender: { id, version }, waiting: 1 })
    const png = await (await import('sharp')).default({ create: { width: 8, height: 8, channels: 3, background: '#ff0000' } }).png().toBuffer()
    await t.sync.rendered(id, version, png)
    const [url] = await list(t.base())
    const sent = Buffer.from(await (await fetch(url)).arrayBuffer())
    expect(sent.subarray(0, 2).toString('hex')).toBe('ffd8')
    expect(sent.equals(await readFile(join(t.dir, 'a.jpg')))).toBe(false)
    // back from the phone, it is known by its bytes
    const sha = createHash('sha256').update(sent).digest('hex')
    expect(t.sync.sentFrom(sha)?.path).toBe(join(t.dir, 'a.jpg'))
  })

  test('the page gives the key to nobody, and shows thumbnails', async () => {
    const t = await setup()
    await t.sync.turnOn()
    t.sync.setFolder(t.dir, true)
    const id = await t.add('a.jpg', '#111111')
    const r = await fetch(t.base())
    expect(r.headers.get('referrer-policy')).toBe('no-referrer')
    expect(await r.text()).toContain('Save to Photos')
    expect((await fetch(`${t.base()}/thumb/${id}`)).status).toBe(404) // not made yet
    await writeFile(join(t.tmp, `${getByPath(t.db, join(t.dir, 'a.jpg'))!.contentHash}.webp`), 'thumb')
    expect(await (await fetch(`${t.base()}/thumb/${id}`)).text()).toBe('thumb')
  })

  test('keeps its certificate across restarts, so the phone warns only once', async () => {
    const t = await setup()
    await t.sync.turnOn()
    const cert = (): string => JSON.parse((t.db.prepare("SELECT value FROM settings WHERE key = 'phone_sync'").get() as { value: string }).value).cert.cert
    const before = cert()
    await t.sync.turnOff()
    await t.sync.turnOn()
    expect(cert()).toBe(before)
  })
})

test('only this network may connect', () => {
  for (const a of ['127.0.0.1', '192.168.1.5', '10.0.0.9', '172.20.1.1', '169.254.3.3', '::ffff:192.168.1.5']) expect(isLocal(a)).toBe(true)
  for (const a of ['8.8.8.8', '172.32.0.1', '::ffff:8.8.8.8', '', undefined]) expect(isLocal(a)).toBe(false)
})

test('picks the Wi-Fi address, not a VPN', () => {
  const v4 = (address: string, internal = false) => [{ address, family: 'IPv4', internal, netmask: '', mac: '', cidr: null }] as never
  expect(lanAddress({ lo0: v4('127.0.0.1', true), utun4: v4('10.0.100.2'), en7: v4('169.254.1.1'), en0: v4('192.168.1.198') })).toBe('192.168.1.198')
  expect(lanAddress({ lo0: v4('127.0.0.1', true) })).toBeNull()
})
