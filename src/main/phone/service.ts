import type { ChildProcess } from 'child_process'
import { createHash, randomUUID } from 'crypto'
import { EventEmitter } from 'events'
import { createReadStream, existsSync } from 'fs'
import { tmpdir } from 'os'
import { mkdir, rename, stat, utimes } from 'fs/promises'
import { join, sep } from 'path'
import type { PhoneKind, PhoneRemoval, PhoneRemovalResult, PhoneState, PhoneStatus } from '@shared/types'
import type { Db } from '../db/db'
import { RpcClient } from '../engine/rpc'
import { contentHash } from '../scan/hash'
import { freeName, groupAssets, isPhonePhoto, monthFolder, partPath, removeOwnPart, type Asset } from './archive'
import type { CatalogEvent, CatalogFile, DeviceEvent, DeviceState } from './protocol'
import { sentFrom } from './sync'
import {
  getItem,
  getItemById,
  removeItem,
  getPhone,
  itemKey,
  libraryCandidates,
  pendingRemovals,
  recordCopied,
  setArchive,
  strandedItems,
  syncWithLibrary,
  upsertPhone,
  type Phone
} from './records'

export type { PhoneState, PhoneStatus }

export interface PhoneServiceDeps {
  db: Db
  /** Start the device helper (null: no phone support on this platform). */
  spawnHelper: () => ChildProcess | null
  /** Make sure the archive folder is in the library (adds it unless a library folder already contains it). */
  ensureLibraryFolder: (path: string) => Promise<void>
  /** After files landed in the archive: index them (the scanner pairs edits and originals). */
  afterCopy: (archivePath: string) => Promise<void>
  restartDelayMs?: number
  /** How long to wait for the phone to answer a call moving `bytes` (default: 2 min + 1 s per MB). */
  callTimeoutMs?: (bytes: number) => number
  /** Folder picx suggests for a phone's photos. */
  suggestArchive?: (phoneName: string) => string
}

interface Connected {
  key: string
  kind: PhoneKind
  phone: Phone
  device: DeviceState
  catalog: CatalogFile[] | null
  running: Promise<void> | null
  rerun: boolean
  again: boolean
  done: number
  total: number
  error: string | null
}

const QUICK_EXIT_MS = 5000
const MAX_QUICK_EXITS = 5

export async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer)
  return h.digest('hex')
}

/**
 * Connected phones: copies new items into each phone's archive folder and keeps the phone records. All policy lives
 * here; the helper only lists, downloads and deletes. Emits 'status' (PhoneStatus[]) on every change.
 */
export class PhoneService extends EventEmitter {
  private rpc: RpcClient | null = null
  private devices = new Map<string, Connected>()
  private stopped = false
  private restartTimer: NodeJS.Timeout | null = null
  /** Helper exits within QUICK_EXIT_MS of starting, in a row: after MAX_QUICK_EXITS it is not started again. */
  private quickExits = 0

  constructor(private deps: PhoneServiceDeps) {
    super()
  }

  start(): void {
    this.stopped = false
    const proc = this.deps.spawnHelper()
    if (!proc) return
    const rpc = new RpcClient(proc)
    const started = Date.now()
    this.rpc = rpc
    rpc.on('event', (msg: DeviceEvent | CatalogEvent) => {
      if (msg.event === 'device') this.onDevice(msg)
      else if (msg.event === 'catalog') this.onCatalog(msg)
    })
    rpc.on('exit', () => {
      if (this.rpc !== rpc) return
      this.rpc = null
      this.devices.clear() // a helper that died has no phones; whatever was mid-copy is retried on reconnect
      this.emitStatus()
      this.quickExits = Date.now() - started < QUICK_EXIT_MS ? this.quickExits + 1 : 0
      if (this.quickExits >= MAX_QUICK_EXITS) return // cannot run here (e.g. macOS older than the helper supports)
      if (!this.stopped) this.restartTimer = setTimeout(() => this.start(), this.deps.restartDelayMs ?? 2000)
    })
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.restartTimer) clearTimeout(this.restartTimer)
    const rpc = this.rpc
    this.rpc = null
    rpc?.kill()
    await Promise.all([...this.devices.values()].map((d) => d.running?.catch(() => undefined)))
    this.devices.clear()
  }

  status(): PhoneStatus[] {
    return [...this.devices.values()].map((d) => this.statusOf(d))
  }

  /** Library changed (scan, trash, restore): bring phone records in line and refresh the counts. */
  libraryChanged(): void {
    syncWithLibrary(this.deps.db)
    this.emitStatus()
  }

  async setArchive(phoneId: number, path: string): Promise<void> {
    await mkdir(path, { recursive: true })
    setArchive(this.deps.db, phoneId, path)
    await this.deps.ensureLibraryFolder(path)
    for (const d of this.devices.values())
      if (d.phone.id === phoneId) {
        d.phone = getPhone(this.deps.db, phoneId)!
        this.kick(d)
      }
    this.emitStatus()
  }

  /** Copy again the items whose laptop files were deleted outside picx. */
  async copyAgain(phoneId: number): Promise<void> {
    const d = [...this.devices.values()].find((x) => x.phone.id === phoneId)
    if (!d) return
    d.again = true
    this.kick(d)
    await d.running
  }

  /** Photos deleted in picx that are still on this phone. */
  removals(phoneId: number): PhoneRemoval[] {
    return pendingRemovals(this.deps.db, phoneId).map((it) => {
      const a = groupAssets(it.files.map((f) => ({ ...f, captured: f.captured ?? 0 })))[0]
      return {
        itemId: it.id,
        name: a?.primary.name ?? it.files[0]?.name ?? '',
        capturedAt: a?.captured ?? 0,
        files: it.files.length
      }
    })
  }

  /**
   * Permanently delete the given photos (all their files) from the connected phone — only items the user deleted in
   * picx. Each file is first read back in full and must match the SHA-256 recorded when it was copied.
   */
  async removeFromPhone(phoneId: number, itemIds: number[]): Promise<PhoneRemovalResult> {
    const d = [...this.devices.values()].find((x) => x.phone.id === phoneId)
    const result: PhoneRemovalResult = { removed: 0, skipped: [] }
    // Never read a phone file for checking while the copy run may be reading it.
    await d?.running?.catch(() => undefined)
    const pending = new Set(pendingRemovals(this.deps.db, phoneId).map((i) => i.id))
    for (const itemId of itemIds) {
      const it = pending.has(itemId) ? getItemById(this.deps.db, itemId) : null
      if (!it) continue
      // An empty list means the phone is not sharing (an Android phone locks its storage), not that everything is gone.
      if (!d || d.device !== 'ready' || !d.catalog?.length || !this.rpc) {
        result.skipped.push({ itemId, reason: 'failed' })
        continue
      }
      const onPhone = it.files.filter((f) =>
        d.catalog!.some((c) => c.folder === f.folder && c.name === f.name)
      )
      if (!onPhone.length) {
        removeItem(this.deps.db, itemId)
        result.skipped.push({ itemId, reason: 'gone' })
        continue
      }
      try {
        if (!(await this.sameAsCopied(d, it.files, it.sha256))) {
          result.skipped.push({ itemId, reason: 'changed' })
          continue
        }
        const r = await this.call<{ deleted: number; failed: unknown[] }>(
          'delete',
          { key: d.key, files: onPhone.map((f) => ({ folder: f.folder, name: f.name })) },
          0
        )
        if (r.failed.length) {
          result.skipped.push({ itemId, reason: 'failed' })
          continue
        }
        removeItem(this.deps.db, itemId)
        result.removed++
      } catch {
        result.skipped.push({ itemId, reason: 'failed' })
      }
    }
    this.emitStatus()
    return result
  }

  /** Read every file of an item back from the phone and compare it with what was copied. */
  private async sameAsCopied(
    d: Connected,
    files: { folder: string; name: string; size: number }[],
    sha: Record<string, string>
  ): Promise<boolean> {
    const run = randomUUID()
    for (const f of files) {
      const c = d.catalog!.find((x) => x.folder === f.folder && x.name === f.name)
      if (!c) continue // already gone from the phone; the rest of the item is still checked
      if (c.size !== f.size || !sha[f.name]) return false
      const part = partPath(join(tmpdir(), `picx-verify-${run}-${f.name}`))
      try {
        await this.call('download', { key: d.key, folder: f.folder, name: f.name, dest: part }, f.size)
        if ((await sha256File(part)) !== sha[f.name]) return false
      } finally {
        await removeOwnPart(part)
      }
    }
    return true
  }

  /** A helper call that gives up when the phone stops answering (unplugged mid-transfer, frozen). */
  private call<T>(method: string, params: Record<string, unknown>, bytes: number): Promise<T> {
    const rpc = this.rpc
    if (!rpc) return Promise.reject(new Error('the phone is not connected'))
    const ms = (this.deps.callTimeoutMs ?? ((b: number) => 120_000 + Math.ceil(b / 1_000_000) * 1000))(bytes)
    let timer: NodeJS.Timeout | undefined
    return Promise.race([
      rpc.call<T>(method, params),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('the phone did not answer')), ms)
      })
    ]).finally(() => clearTimeout(timer))
  }

  // ---------------------------------------------------------------------------------------------

  private onDevice(e: DeviceEvent): void {
    if (e.state === 'gone') {
      this.devices.delete(e.key)
    } else {
      const phone = upsertPhone(this.deps.db, e.key, e.name)
      const d = this.devices.get(e.key) ?? {
        key: e.key,
        kind: e.kind ?? 'iphone',
        phone,
        device: e.state,
        catalog: null,
        running: null,
        rerun: false,
        again: false,
        done: 0,
        total: 0,
        error: null
      }
      d.phone = phone
      d.device = e.state
      if (e.state !== 'ready') d.catalog = null // a fresh catalog arrives after unlock
      this.devices.set(e.key, d)
    }
    this.emitStatus()
  }

  private onCatalog(e: CatalogEvent): void {
    const d = this.devices.get(e.key)
    if (!d) return
    d.catalog = d.kind === 'android' ? e.files.filter(isPhonePhoto) : e.files
    this.kick(d)
    this.emitStatus()
  }

  private kick(d: Connected): void {
    if (d.running) {
      d.rerun = true
      return
    }
    d.done = 0
    d.total = 0
    // Started after `running` is set: the statuses it sends must not say that nothing is going on.
    d.running = Promise.resolve().then(() => this.copyRun(d)).finally(() => {
      d.running = null
      if (d.rerun && this.devices.get(d.key) === d) {
        d.rerun = false
        this.kick(d)
      }
      this.emitStatus()
    })
  }

  private archiveState(d: Connected): 'needs-archive' | 'archive-unavailable' | null {
    if (!d.phone.archivePath) return 'needs-archive'
    if (!existsSync(d.phone.archivePath)) return 'archive-unavailable'
    return null
  }

  private async copyRun(d: Connected): Promise<void> {
    if (d.device !== 'ready' || !d.catalog || this.archiveState(d)) return
    const archive = d.phone.archivePath!
    const again = d.again
    d.again = false
    const todo = groupAssets(d.catalog, d.kind).filter((a) => {
      const it = getItem(this.deps.db, d.phone.id, this.keyOf(a))
      return !it || (again && it.state === 'gone_from_laptop')
    })
    d.done = 0
    d.total = todo.length
    d.error = null
    if (!todo.length) return
    this.emitStatus()
    let copied = 0
    for (const a of todo) {
      if (d.device !== 'ready' || this.devices.get(d.key) !== d || !this.rpc) break
      try {
        if ((await this.copyAsset(d, a, archive)) === 'copied') copied++
      } catch (err) {
        d.error = err instanceof Error ? err.message : String(err)
        break
      }
      d.done++
      this.emitStatus()
    }
    if (copied) await this.deps.afterCopy(archive)
    syncWithLibrary(this.deps.db)
  }

  private keyOf(a: Asset): string {
    return itemKey(a.folder, a.asset, a.captured, a.total)
  }

  /** Download every file of the asset under hidden names, check sizes, hash, then link or move into place. */
  private async copyAsset(d: Connected, a: Asset, archive: string): Promise<'copied' | 'linked'> {
    const dir = join(archive, monthFolder(a.captured))
    await mkdir(dir, { recursive: true })
    const planned = new Set<string>()
    const parts: { file: CatalogFile; final: string; part: string; inPlace: boolean }[] = []
    const sha256: Record<string, string> = {}
    try {
      for (const file of a.files) {
        const name = freeName(file.name, (n) => planned.has(n) || existsSync(join(dir, n)))
        planned.add(name)
        const final = join(dir, name)
        const part = partPath(final)
        const entry = { file, final, part, inPlace: false }
        parts.push(entry)
        await this.call('download', { key: d.key, folder: file.folder, name: file.name, dest: part }, file.size)
        const size = (await stat(part)).size
        if (size !== file.size)
          throw new Error(`${file.name}: copied ${size} of ${file.size} bytes`)
        sha256[file.name] = await sha256File(part)
        // The very same file is already there (an interrupted earlier copy): use it instead of adding "name (2)".
        const existing = join(dir, file.name)
        if (
          name !== file.name &&
          !planned.has(file.name) &&
          (await stat(existing)).size === file.size &&
          (await sha256File(existing)) === sha256[file.name]
        ) {
          await removeOwnPart(part)
          entry.final = existing
          entry.inPlace = true
          planned.add(file.name)
        }
      }
      const primary = parts.find((p) => p.file === a.primary)!
      // Link instead of copying only a single-file item: for a photo with several files (edit, original, Live video,
      // edit files) the library copy of one of them is not an archive of the rest.
      const single = a.files.length === 1
      // What "Sync to phone" put there isn't a new photo, even when it is the finished copy of an edited one.
      const sent = single ? sentFrom(this.deps.db, sha256[a.primary.name]) : null
      const match = sent?.path ?? (single ? await this.libraryMatch(a.primary.size, sha256[a.primary.name], archive) : null)
      if (match) {
        await Promise.all(parts.map((p) => removeOwnPart(p.part)))
        recordCopied(this.deps.db, d.phone.id, this.keyOf(a), {
          files: a.files,
          sha256,
          mediaPath: match,
          state: 'linked',
          contentHash: sent?.contentHash ?? (await contentHash(match, a.primary.size)),
          size: sent?.size ?? a.primary.size
        })
        return 'linked'
      }
      // Files carry the capture time as their date (the scanner pairs an edit with its original by it).
      const when = new Date(a.captured)
      for (const p of parts) {
        const t = p.file.captured ? new Date(p.file.captured) : when
        await utimes(p.inPlace ? p.final : p.part, t, t)
      }
      for (const p of parts) if (!p.inPlace) await rename(p.part, p.final)
      recordCopied(this.deps.db, d.phone.id, this.keyOf(a), {
        files: a.files,
        sha256,
        mediaPath: primary.final,
        state: 'copied',
        contentHash: await contentHash(primary.final, a.primary.size),
        size: a.primary.size
      })
      return 'copied'
    } catch (err) {
      await Promise.all(parts.map((p) => removeOwnPart(p.part)))
      throw err
    }
  }

  /** A library photo outside this archive with exactly these bytes (an earlier manual import). */
  private async libraryMatch(size: number, sha: string, archive: string): Promise<string | null> {
    for (const c of libraryCandidates(this.deps.db, size)) {
      if (c.path.startsWith(archive + sep)) continue
      const h = await sha256File(c.path).catch(() => null)
      if (h === sha) return c.path
    }
    return null
  }

  private statusOf(d: Connected): PhoneStatus {
    const state: PhoneState =
      d.device === 'locked'
        ? 'locked'
        : d.device === 'untrusted'
          ? 'untrusted'
          : (this.archiveState(d) ?? (d.running ? (d.total ? 'copying' : 'checking') : d.catalog ? 'ready' : 'checking'))
    return {
      id: d.phone.id,
      name: d.phone.name,
      kind: d.kind,
      state,
      archivePath: d.phone.archivePath,
      suggestedArchive: (this.deps.suggestArchive ?? ((n: string) => n))(d.phone.name),
      done: d.done,
      total: d.total,
      pendingRemovals: pendingRemovals(this.deps.db, d.phone.id).length,
      stranded: strandedItems(this.deps.db, d.phone.id).length,
      error: d.error
    }
  }

  private emitStatus(): void {
    this.emit('status', this.status())
  }
}
