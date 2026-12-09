import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { EventEmitter } from 'events'
import { createReadStream, existsSync } from 'fs'
import { stat } from 'fs/promises'
import type { IncomingMessage, ServerResponse } from 'http'
import { createServer, type Server } from 'https'
import type { AddressInfo, Socket } from 'net'
import type { NetworkInterfaceInfo } from 'os'
import { join, parse } from 'path'
import { Transform } from 'stream'
import { pipeline } from 'stream/promises'
import { extOf } from '@shared/formats'
import type { PhoneSyncState } from '@shared/types'
import { transaction, type Db } from '../db/db'
import { writeExport } from '../export'
import { isWithin } from '../library/folders'
import { makeCertificate, stillGood, type Certificate } from './certificate'
import { syncPage } from './syncPage'

/** What an iPhone's Photos app takes. */
const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.heic': 'image/heic',
  '.heif': 'image/heif', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v'
}
const FIRST_PORT = 47825
/** The most items the page shows at once; more follow as those are saved. */
const LISTED = 200

/** An item as the phone's page gets it. */
export interface SyncItem {
  id: number
  name: string
  type: string
  size: number
}

/** Whether an address is on a home or office network (or this computer), not the internet. */
export function isLocal(address: string | undefined): boolean {
  const a = (address ?? '').replace(/^::ffff:/, '')
  return /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a)
}

/** This computer's address on the Wi-Fi or wired network: not a VPN's or a virtual machine's. */
export function lanAddress(all: NodeJS.Dict<NetworkInterfaceInfo[]>): string | null {
  const found = Object.entries(all)
    .filter(([name]) => !/^(utun|tun|tap|ppp|bridge|vmnet|vbox|veth|docker|br-|vEthernet)/i.test(name))
    .flatMap(([name, list]) => (list ?? []).map((i) => ({ name, ...i })))
    .filter((i) => i.family === 'IPv4' && !i.internal && isLocal(i.address) && !i.address.startsWith('169.254.'))
  const rank = (name: string): number => (/^en0$|^wl|wi-?fi/i.test(name) ? 0 : /^e/i.test(name) ? 1 : 2)
  return found.sort((a, b) => rank(a.name) - rank(b.name))[0]?.address ?? null
}

interface Saved {
  on: boolean
  key: string
  port: number
  folders: string[]
  lastSync: number | null
  cert?: Certificate
}

interface Waiting {
  id: number
  path: string
  size: number
  hash: string
  edit: number | null
  folder: string
}

export interface PhoneSyncDeps {
  db: Db
  /** Where finished copies of edited photos wait; removed when picx quits. */
  tempDir: string
  /** A photo's thumbnail (its edited one, given the edit's version), if made. */
  thumb(hash: string, edit: number | null): string | null
  address(): string | null
  firstPort?: number
}

/**
 * Sends new photos and videos to an iPhone: scanning the QR code opens a page from this server, which shows what is
 * waiting, saves it to Photos, and says so. Everything needs the secret key in the address, and only waiting items can be read.
 */
export class PhoneSync extends EventEmitter {
  private server: Server | null = null
  private connections = new Set<Socket>()
  private error: string | null = null
  private saved: Saved
  /** Finished copies of edited photos, by `<id>-<edit version>`; null: couldn't be made. */
  private copies = new Map<string, string | null>()
  /** What was downloaded in full, by media id: what "done" then refers to. */
  private served = new Map<number, { hash: string; size: number }>()

  constructor(private deps: PhoneSyncDeps) {
    super()
    let s: Partial<Saved> = {}
    try {
      const r = deps.db.prepare("SELECT value FROM settings WHERE key = 'phone_sync'").get() as { value: string } | undefined
      s = r ? JSON.parse(r.value) : {}
    } catch {
      // unreadable: as if never set up
    }
    this.saved = {
      on: s.on === true && typeof s.key === 'string' && s.key.length >= 16,
      key: typeof s.key === 'string' ? s.key : '',
      port: Number(s.port) || 0,
      folders: Array.isArray(s.folders) ? s.folders.filter((f) => typeof f === 'string') : [],
      lastSync: typeof s.lastSync === 'number' ? s.lastSync : null,
      cert: s.cert
    }
  }

  get isOn(): boolean {
    return this.saved.on
  }

  async start(): Promise<void> {
    if (this.saved.on) await this.listen()
    this.changed()
  }

  async stop(): Promise<void> {
    const s = this.server
    this.server = null
    if (!s) return
    for (const c of this.connections) c.destroy() // also those still saying hello
    await new Promise((r) => s.close(r))
  }

  async turnOn(): Promise<void> {
    if (this.saved.on && this.server) return
    this.saved.on = true
    if (!this.saved.key) this.saved.key = newKey()
    this.save()
    await this.listen()
    this.changed()
  }

  async turnOff(): Promise<void> {
    this.saved.on = false
    this.save()
    await this.stop()
    this.error = null
    this.changed()
  }

  /** A new key: pages opened with the old code stop working. */
  newCode(): void {
    this.saved.key = newKey()
    this.save()
    this.changed()
  }

  /** Send what is added to this folder from now on (or no longer). What it holds already counts as there. */
  setFolder(path: string, on: boolean): void {
    const rest = this.saved.folders.filter((f) => f !== path)
    if (on && rest.length === this.saved.folders.length) {
      const add = this.deps.db.prepare('INSERT OR IGNORE INTO phone_sent (content_hash, size, state, tries) VALUES (?, ?, ?, 0)')
      const all = this.deps.db.prepare('SELECT path, content_hash AS hash, size FROM media').all() as { path: string; hash: string; size: number }[]
      transaction(this.deps.db, () => {
        for (const m of all) if (isWithin(path, m.path)) add.run(m.hash, m.size, 'existing')
      })
    }
    this.saved.folders = on ? [...rest, path] : rest
    this.save()
    this.changed()
  }

  /** Send this library item even though its folder held it when chosen (it must be in a chosen folder). */
  sendItem(mediaId: number): void {
    this.deps.db
      .prepare("DELETE FROM phone_sent WHERE state = 'existing' AND (content_hash, size) IN (SELECT content_hash, size FROM media WHERE id = ?)")
      .run(mediaId)
    this.changed()
  }

  /** Whether what is added to this folder is sent. */
  sends(path: string): boolean {
    return this.saved.folders.some((f) => isWithin(f, path))
  }

  /** Also send what the chosen folders held when they were chosen. */
  sendExisting(): void {
    const del = this.deps.db.prepare("DELETE FROM phone_sent WHERE content_hash = ? AND size = ? AND state = 'existing'")
    transaction(this.deps.db, () => {
      for (const m of this.candidates('existing')) del.run(m.hash, m.size)
    })
    this.changed()
  }

  changed(): void {
    this.emit('status', this.state())
  }

  state(): PhoneSyncState {
    const address = this.deps.address()
    const { sent } = this.deps.db.prepare("SELECT count(*) AS sent FROM phone_sent WHERE state = 'sent'").get() as { sent: number }
    const all = this.saved.on ? this.candidates('waiting') : []
    const ok = all.filter((m) => this.sendable(m))
    const unrendered = ok.find((m) => m.edit != null && !this.copies.has(`${m.id}-${m.edit}`))
    return {
      on: this.saved.on,
      error: this.error ?? (this.saved.on && !address ? 'This computer isn’t on a Wi-Fi or wired network.' : null),
      url: this.saved.on && this.server && address ? `https://${address}:${this.saved.port}/${this.saved.key}` : null,
      folders: this.saved.folders,
      waiting: ok.length,
      existing: this.saved.on ? this.candidates('existing').filter((m) => this.sendable(m)).length : 0,
      unsupported: all.length - ok.length,
      sent,
      lastSync: this.saved.lastSync,
      toRender: unrendered ? { id: unrendered.id, version: unrendered.edit! } : null
    }
  }

  /** The finished copy of an edited photo, or null when it couldn't be made. */
  async rendered(id: number, version: number, png: Uint8Array | null): Promise<void> {
    const m = this.deps.db.prepare('SELECT path FROM media WHERE id = ?').get(id) as { path: string } | undefined
    const key = `${id}-${version}`
    if (!m || this.copies.has(key) || !Number.isInteger(id) || !Number.isInteger(version)) return
    const target = join(this.deps.tempDir, `sync-${key}.jpg`)
    try {
      if (!png) throw new Error('not rendered')
      if (!existsSync(target)) await writeExport(m.path, Buffer.from(png.buffer, png.byteOffset, png.byteLength), target, 'jpeg', 92)
      this.copies.set(key, target)
    } catch {
      this.copies.set(key, null)
    }
    this.changed()
  }

  /** The library photo whose sent copy has exactly these bytes. */
  sentFrom(sha256: string): { path: string; contentHash: string; size: number } | null {
    return sentFrom(this.deps.db, sha256)
  }

  // ---------------------------------------------------------------------------------------------

  private save(): void {
    this.deps.db
      .prepare("INSERT INTO settings (key, value) VALUES ('phone_sync', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(this.saved))
  }

  /** Photos in the chosen folders that aren't on the phone yet: new ones, or those there when the folder was chosen. Or (`sent`) those that are. */
  private candidates(which: 'waiting' | 'existing' | 'sent'): Waiting[] {
    if (!this.saved.folders.length) return []
    const rows = this.deps.db
      .prepare(
        `SELECT m.id, m.path, m.size, m.content_hash AS hash, e.version AS edit
         FROM media m LEFT JOIN edits e ON e.media_id = m.id LEFT JOIN phone_sent s ON s.content_hash = m.content_hash AND s.size = m.size
         WHERE m.status = 'ok' AND m.flag != 'reject' AND coalesce(s.state, 'waiting') = ?
           AND NOT EXISTS (SELECT 1 FROM phone_items p WHERE p.content_hash = m.content_hash AND p.size = m.size)
           AND NOT EXISTS (SELECT 1 FROM review_decisions r WHERE r.media_id = m.id AND r.decision = 'reject')
         ORDER BY coalesce(s.tries, 0), m.id`
      )
      .all(which) as unknown as Waiting[]
    const seen = new Set<string>()
    return rows.filter((m) => {
      const k = `${m.hash}-${m.size}`
      if (seen.has(k) || !this.saved.folders.some((f) => isWithin(f, m.path))) return false
      seen.add(k)
      return true
    })
  }

  private sendable(m: Waiting): boolean {
    return m.edit != null ? this.copies.get(`${m.id}-${m.edit}`) !== null : extOf(m.path) in MIME
  }

  /** The file to send for an item, or null when there is none (yet). */
  private fileOf(m: Waiting): string | null {
    if (!this.sendable(m)) return null
    const f = m.edit != null ? this.copies.get(`${m.id}-${m.edit}`) : m.path
    return f && existsSync(f) ? f : null
  }

  private async listen(): Promise<void> {
    if (this.server) return
    this.error = null
    if (!stillGood(this.saved.cert, Date.now())) this.saved.cert = makeCertificate(Date.now())
    const { key, cert } = this.saved.cert!
    const first = this.deps.firstPort ?? FIRST_PORT
    const ports = this.saved.port ? [this.saved.port] : Array.from({ length: 10 }, (_, i) => (first ? first + i : 0))
    for (const port of ports) {
      const s = createServer({ key, cert }, (req, res) => {
        this.answer(req, res).catch(() => res.destroy())
      })
      const ok = await new Promise<boolean>((resolve) => {
        s.once('error', () => resolve(false))
        s.listen(port, '0.0.0.0', () => resolve(true))
      })
      if (!ok) continue
      s.on('error', () => undefined)
      s.on('connection', (c: Socket) => {
        this.connections.add(c)
        c.once('close', () => this.connections.delete(c))
      })
      this.server = s
      this.saved.port = (s.address() as AddressInfo).port
      this.save()
      return
    }
    this.error = 'Another app is using picx’s connection. Restart the computer, then try again.'
  }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0]
    const [, key = '', what = '', id = '', ...rest] = path.split('/')
    const none = (): void => void res.writeHead(404).end()
    if (rest.length || !this.saved.on || !isLocal(req.socket.remoteAddress) || !sameKey(key, this.saved.key)) return none()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer') // the key is in the address
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.method === 'POST' && what === 'done' && !id) {
      const ids = await readIds(req)
      if (!ids) return void res.writeHead(400).end()
      const put = this.deps.db.prepare("UPDATE phone_sent SET state = 'sent', sent_at = ? WHERE content_hash = ? AND size = ?")
      transaction(this.deps.db, () => {
        for (const n of ids) {
          const s = this.served.get(n)
          if (s) put.run(Date.now(), s.hash, s.size)
        }
      })
      this.changed()
      res.writeHead(200).end('ok')
    } else if (req.method !== 'GET') none()
    else if (what === '' && !id) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self'"
      })
      res.end(syncPage())
    } else if (what === 'list' && !id) {
      const ready = this.candidates('waiting').flatMap((m) => {
        const file = this.fileOf(m)
        return file ? [{ m, file }] : []
      })
      const items: SyncItem[] = []
      for (const { m, file } of ready.slice(0, LISTED)) {
        const info = await stat(file).catch(() => null)
        if (info) items.push({ id: m.id, name: this.nameOf(m), type: MIME[extOf(file)], size: info.size })
      }
      this.saved.lastSync = Date.now()
      this.save()
      this.changed()
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ items, total: ready.length }))
    } else if (what === 'item' || what === 'thumb') {
      const is = (x: Waiting): boolean => x.id === Number(id)
      // What was just saved can be saved again, until picx quits.
      const m = this.candidates('waiting').find(is) ?? (this.served.has(Number(id)) ? this.candidates('sent').find(is) : undefined)
      if (!m) return none()
      const file = what === 'item' ? this.fileOf(m) : this.deps.thumb(m.hash, m.edit)
      if (!file || !existsSync(file)) return none()
      if (what === 'item') return this.send(m, file, res)
      res.writeHead(200, { 'Content-Type': 'image/webp' })
      await pipeline(createReadStream(file), res)
    } else none()
  }

  private nameOf(m: Waiting): string {
    const p = parse(m.path)
    return m.edit != null ? `${p.name}.jpg` : p.base
  }

  private async send(m: Waiting, file: string, res: ServerResponse): Promise<void> {
    const size = (await stat(file)).size
    const hash = createHash('sha256')
    const tee = new Transform({
      transform(chunk, _enc, cb) {
        hash.update(chunk)
        cb(null, chunk)
      }
    })
    // Counted before it is sent, so that an item that always fails goes behind the others.
    const put = this.deps.db.prepare(
      `INSERT INTO phone_sent (content_hash, size, state, tries) VALUES (?, ?, 'waiting', 1)
       ON CONFLICT(content_hash, size) DO UPDATE SET tries = tries + 1`
    )
    put.run(m.hash, m.size)
    res.writeHead(200, {
      'Content-Type': MIME[extOf(file)],
      'Content-Length': size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(this.nameOf(m))}`
    })
    const source = size ? createReadStream(file, { end: size - 1 }) : createReadStream(file)
    // Recorded before the last byte leaves: the phone may say "done" at once.
    tee.on('end', () => {
      this.deps.db.prepare('UPDATE phone_sent SET sha256 = ? WHERE content_hash = ? AND size = ?').run(hash.digest('hex'), m.hash, m.size)
      this.served.set(m.id, { hash: m.hash, size: m.size })
    })
    await pipeline(source, tee, res)
  }
}

/** The library photo whose copy sent to a phone has exactly these bytes. */
export function sentFrom(db: Db, sha256: string): { path: string; contentHash: string; size: number } | null {
  const r = db
    .prepare(
      `SELECT m.path, m.content_hash AS contentHash, m.size FROM phone_sent s JOIN media m ON m.content_hash = s.content_hash AND m.size = s.size
       WHERE s.sha256 = ? AND m.status = 'ok' ORDER BY m.id LIMIT 1`
    )
    .get(sha256) as { path: string; contentHash: string; size: number } | undefined
  return r ?? null
}

const newKey = (): string => randomBytes(16).toString('hex')

function sameKey(a: string, b: string): boolean {
  const h = (s: string): Buffer => createHash('sha256').update(s).digest()
  return b.length >= 16 && timingSafeEqual(h(a), h(b))
}

/** The ids in a request, or null when it isn't a list of them. */
async function readIds(req: IncomingMessage): Promise<number[] | null> {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > 100_000) return null
  }
  try {
    const v: unknown = JSON.parse(body)
    return Array.isArray(v) && v.every((n) => Number.isInteger(n)) ? v : null
  } catch {
    return null
  }
}
