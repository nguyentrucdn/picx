import { createHash } from 'crypto'
import { EventEmitter } from 'events'
import { existsSync, mkdirSync, readdirSync } from 'fs'
import { open, rename, rm } from 'fs/promises'
import { join } from 'path'
import {
  MODEL_ID,
  recipeSupported,
  type ModelEntry,
  type ModelInfo,
  type ModelState
} from '@shared/models'
import type { Db } from '../db/db'
import type { CatalogSource } from './catalog'
import { styledStyle } from './styledName'

const MAX_DOWNLOADS = 3
const PROGRESS_MS = 250

interface Download {
  abort: AbortController
  done: Promise<void>
}

/**
 * The AI models on this computer: `<dir>/<id>.onnx`, downloaded from the catalog's links and checked against its size
 * and sha256 before use. Deletes only its own model and part files, and the styled pictures made with a model.
 */
export class ModelStore extends EventEmitter {
  private states = new Map<string, ModelState>()
  private downloads = new Map<string, Download>()
  private running = 0
  private waiting: (() => void)[] = []
  private fetchFn: typeof fetch

  constructor(
    private opts: { dir: string; catalog: CatalogSource; styledCache: string; fetch?: typeof fetch }
  ) {
    super()
    this.fetchFn = opts.fetch ?? fetch
  }

  list(): ModelInfo[] {
    const listed = this.opts.catalog.current().models
    const out: ModelInfo[] = listed.map((entry) => ({
      entry,
      state: this.stateOf(entry.id),
      listed: true,
      supported: recipeSupported(entry.recipe)
    }))
    for (const id of this.onDisk()) {
      if (listed.some((e) => e.id === id)) continue
      out.push({ entry: unlisted(id), state: { kind: 'ready' }, listed: false, supported: false })
    }
    return out
  }

  /** The model's file, when downloaded and checked (with its second file, when it has one). */
  file(id: string): string | null {
    if (!MODEL_ID.test(id)) return null
    const f = this.path(id)
    const entry = this.opts.catalog.current().models.find((m) => m.id === id)
    if (entry?.extra && !existsSync(this.extraPath(id))) return null
    return existsSync(f) && !this.downloads.has(id) ? f : null
  }

  /** The model's second file, when it has one and it is downloaded. */
  extraFile(id: string): string | null {
    return this.file(id) && existsSync(this.extraPath(id)) ? this.extraPath(id) : null
  }

  /** Download and check a listed model; failures end in the 'failed' state rather than throwing. */
  add(id: string): Promise<void> {
    const entry = this.opts.catalog.current().models.find((m) => m.id === id)
    if (!entry) return Promise.reject(new Error(`No model ${id}`))
    const running = this.downloads.get(id)
    if (running) return running.done
    if (this.file(id)) return Promise.resolve()
    const abort = new AbortController()
    const done = this.download(entry, abort.signal).finally(() => {
      this.downloads.delete(id)
      this.emit('change')
    })
    this.downloads.set(id, { abort, done })
    this.setState(id, { kind: 'downloading', fraction: 0 })
    return done
  }

  /** Cancel a download, or delete a model and the styled pictures made with it. */
  async remove(id: string): Promise<void> {
    if (!MODEL_ID.test(id)) throw new Error(`Bad model id ${id}`)
    const d = this.downloads.get(id)
    if (d) {
      d.abort.abort()
      await d.done
    }
    await rm(this.path(id), { force: true })
    await rm(`${this.path(id)}.part`, { force: true })
    await rm(this.extraPath(id), { force: true })
    await rm(`${this.extraPath(id)}.part`, { force: true })
    if (existsSync(this.opts.styledCache)) {
      for (const f of readdirSync(this.opts.styledCache)) {
        if (styledStyle(f) === id) await rm(join(this.opts.styledCache, f), { force: true })
      }
    }
    this.states.delete(id)
    this.emit('change')
  }

  /** How many photos' saved edits use this style. */
  usage(db: Db, id: string): number {
    const r = db
      .prepare("SELECT count(*) AS n FROM edits WHERE json_extract(params, '$.style.id') = ?")
      .get(id) as { n: number }
    return r.n
  }

  private path(id: string): string {
    return join(this.opts.dir, `${id}.onnx`)
  }

  private extraPath(id: string): string {
    return join(this.opts.dir, `${id}.2.onnx`)
  }

  private onDisk(): string[] {
    if (!existsSync(this.opts.dir)) return []
    return readdirSync(this.opts.dir)
      .filter((f) => f.endsWith('.onnx'))
      .map((f) => f.slice(0, -5))
      .filter((id) => MODEL_ID.test(id) && !this.downloads.has(id))
  }

  private stateOf(id: string): ModelState {
    const s = this.states.get(id)
    if (s && s.kind !== 'ready') return s
    return this.file(id) ? { kind: 'ready' } : (s ?? { kind: 'absent' })
  }

  private setState(id: string, s: ModelState): void {
    this.states.set(id, s)
    this.emit('change')
  }

  private async slot(): Promise<() => void> {
    if (this.running >= MAX_DOWNLOADS) await new Promise<void>((r) => this.waiting.push(r))
    this.running++
    return () => {
      this.running--
      this.waiting.shift()?.()
    }
  }

  private async download(entry: ModelEntry, signal: AbortSignal): Promise<void> {
    const release = await this.slot()
    const files = [
      { url: entry.url, bytes: entry.bytes, sha256: entry.sha256, dest: this.path(entry.id) },
      ...(entry.extra ? [{ ...entry.extra, dest: this.extraPath(entry.id) }] : [])
    ]
    const total = files.reduce((n, f) => n + f.bytes, 0)
    let before = 0
    try {
      if (signal.aborted) throw new Error('cancelled')
      mkdirSync(this.opts.dir, { recursive: true })
      for (const f of files) {
        if (!existsSync(f.dest))
          await this.fetchChecked(f, signal, (got) =>
            this.setState(entry.id, { kind: 'downloading', fraction: (before + got) / total })
          )
        before += f.bytes
      }
      this.states.set(entry.id, { kind: 'ready' })
    } catch (err) {
      if (signal.aborted) this.states.delete(entry.id)
      else
        this.states.set(entry.id, {
          kind: 'failed',
          reason: err instanceof Error ? err.message : String(err)
        })
    } finally {
      release()
    }
  }

  /** Download one file to `dest`, checking its size and sha256; nothing is left behind if it fails. */
  private async fetchChecked(
    f: { url: string; bytes: number; sha256: string; dest: string },
    signal: AbortSignal,
    progress: (got: number) => void
  ): Promise<void> {
    const part = `${f.dest}.part`
    try {
      const res = await this.fetchFn(f.url, { signal, redirect: 'follow' })
      if (!res.ok || !res.body) throw new Error(`The download failed (${res.status})`)
      const hash = createHash('sha256')
      const fh = await open(part, 'w')
      let got = 0
      let shown = 0
      try {
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          got += value.length
          if (got > f.bytes) {
            await reader.cancel()
            throw new Error('The download is bigger than expected; the check failed')
          }
          hash.update(value)
          await fh.write(value)
          if (Date.now() - shown >= PROGRESS_MS) {
            shown = Date.now()
            progress(got)
          }
        }
      } finally {
        await fh.close()
      }
      if (got !== f.bytes) throw new Error('The download is incomplete; the check failed')
      if (hash.digest('hex') !== f.sha256) throw new Error("The downloaded file didn't pass the check")
      await rename(part, f.dest)
    } catch (err) {
      await rm(part, { force: true })
      throw err
    }
  }
}

function unlisted(id: string): ModelEntry {
  return {
    id,
    group: 'No longer listed',
    name: id,
    use: 'style',
    url: 'https://invalid.invalid/',
    bytes: 0,
    sha256: '',
    licence: '',
    licenceUrl: '',
    sourceUrl: '',
    sample: '',
    recipe: {} as ModelEntry['recipe']
  }
}
