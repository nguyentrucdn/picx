import { createHash } from 'crypto'
import { EventEmitter } from 'events'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { rm } from 'fs/promises'
import { join } from 'path'
import sharp from '../imaging'
import type { ClipItem } from '@shared/types'
import type { EditParams } from '@shared/edits'

const MAX = 10
const OWN_COPY_MS = 5000
const ID = /^[0-9a-f]{16}$/

/**
 * The last pictures copied to the clipboard, newest first, in their own folder: `<id>.png` and `index.json`.
 * A picture's id is a hash of its pixels, so the same picture copied from two apps is kept once.
 */
export class ClipKeeper extends EventEmitter {
  private items: ClipItem[]
  /** A picture of this list just put on the clipboard by picx: what comes back next, soon, is that one. */
  private own: { id: string; at: number; width: number; height: number } | null = null

  constructor(
    private dir: string,
    private now: () => number = Date.now
  ) {
    super()
    mkdirSync(dir, { recursive: true })
    try {
      const l = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as ClipItem[]
      this.items = Array.isArray(l) ? l.filter((c) => ID.test(c?.id)) : []
    } catch {
      this.items = []
    }
  }

  list(): ClipItem[] {
    return this.items.map((c) => ({ ...c }))
  }

  /** The picture's file, for an id in the list only. */
  file(id: string): string | null {
    return this.items.some((c) => c.id === id) ? join(this.dir, `${id}.png`) : null
  }

  /** picx put this picture on the clipboard: the next one to arrive, soon and the same size, is it, however the clipboard stored it. */
  async copiedFromHere(id: string): Promise<void> {
    const file = this.shown(id)
    const m = file
      ? await sharp(file)
          .metadata()
          .catch(() => null)
      : null
    if (m?.width && m.height) this.own = { id, at: this.now(), width: m.width, height: m.height }
  }

  /** What to show, copy or save: the edited picture, if it has edits; else the original. */
  shown(id: string): string | null {
    const c = this.items.find((x) => x.id === id)
    if (!c) return null
    return join(this.dir, c.edits ? `${id}-edited.png` : `${id}.png`)
  }

  /** Its edits and the picture they make (PNG); null and null take them off. */
  setEdits(id: string, edits: EditParams | null, png: Buffer | Uint8Array | null): void {
    const c = this.items.find((x) => x.id === id)
    if (!c) return
    if (edits && png) {
      writeFileSync(join(this.dir, `${id}-edited.png`), png)
      c.edits = edits
    } else {
      rmSync(join(this.dir, `${id}-edited.png`), { force: true })
      delete c.edits
    }
    c.editVersion = (c.editVersion ?? 0) + 1
    this.save()
  }

  /** Keep the picture in this file (any format sharp reads); its id, or null if it isn't a picture. */
  async add(file: string): Promise<string | null> {
    let img: { data: Buffer; info: { width: number; height: number; channels: number } }
    try {
      img = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    } catch {
      return null
    }
    const own = this.own
    this.own = null
    const same = own && own.width === img.info.width && own.height === img.info.height // the clipboard keeps the size
    if (
      own &&
      same &&
      this.now() - own.at < OWN_COPY_MS &&
      this.items.some((c) => c.id === own.id)
    ) {
      this.items = [
        { ...this.items.find((c) => c.id === own.id)!, at: this.now() },
        ...this.items.filter((c) => c.id !== own.id)
      ]
      this.save()
      return own.id
    }
    const { width, height } = img.info
    const id = createHash('sha256')
      .update(`${width}x${height}:`)
      .update(img.data)
      .digest('hex')
      .slice(0, 16)
    const had = this.items.find((c) => c.id === id)
    if (!had)
      await sharp(img.data, { raw: { width, height, channels: 4 } })
        .png()
        .toFile(join(this.dir, `${id}.png`))
    this.items = [
      { ...had, id, width, height, at: this.now() },
      ...this.items.filter((c) => c.id !== id)
    ]
    for (const c of this.items.splice(MAX)) await this.removeFile(c.id)
    this.save()
    return id
  }

  /** It has been saved to the library as this item. */
  markSaved(id: string, mediaId: number): void {
    const c = this.items.find((x) => x.id === id)
    if (!c) return
    c.savedId = mediaId
    this.save()
  }

  async remove(id: string): Promise<void> {
    if (!this.items.some((c) => c.id === id)) return
    this.items = this.items.filter((c) => c.id !== id)
    await this.removeFile(id)
    this.save()
  }

  async clear(): Promise<void> {
    const all = this.items
    this.items = []
    for (const c of all) await this.removeFile(c.id)
    this.save()
  }

  /** Only ever one of its own pictures: `<16 hex digits>.png` in its own folder. */
  private async removeFile(id: string): Promise<void> {
    if (!ID.test(id)) return
    await rm(join(this.dir, `${id}.png`), { force: true })
    await rm(join(this.dir, `${id}-edited.png`), { force: true })
  }

  private save(): void {
    writeFileSync(join(this.dir, 'index.json'), JSON.stringify(this.items))
    this.emit('changed')
  }
}
