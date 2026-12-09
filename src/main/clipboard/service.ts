import { copyFile, mkdir, readFile, utimes } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'
import { USER_ERRORS } from '@shared/api'
import type { Db } from '../db/db'
import { getById, getByPath } from '../library/media'
import type { ClipKeeper } from './keeper'

export interface ClipServiceDeps {
  db: Db
  keeper: ClipKeeper
  /** Where saved pictures go: picx Clipboard in the user's Pictures. */
  folder: string
  /** Make sure this folder is in the library, and that a file just put in it is found. */
  libraryFolder(path: string): Promise<void>
  copyPicture(png: Buffer): Promise<void>
  sync: {
    isOn: boolean
    sends(path: string): boolean
    setFolder(path: string, on: boolean): void
    sendItem(mediaId: number): void
  } | null
  /** How long to wait for a saved picture to be found. */
  waitMs?: number
}

const two = (n: number): string => String(n).padStart(2, '0')
/** "Clipboard 2026-12-09 at 17.05.12" (in local time), as macOS names screenshots. */
export function clipName(at: number): string {
  const d = new Date(at)
  return `Clipboard ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} at ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`
}

/** What can be done to a picture of the Clipboard page. */
export class ClipService {
  constructor(private d: ClipServiceDeps) {}

  private item(id: string): { file: string; at: number; savedId?: number } {
    const c = this.d.keeper.list().find((x) => x.id === id)
    const file = this.d.keeper.shown(id) // with its edits, if any
    if (!c || !file) throw new Error(USER_ERRORS.notFound)
    return { file, at: c.at, savedId: c.savedId }
  }

  async copy(id: string): Promise<void> {
    const { file } = this.item(id)
    await this.d.keeper.copiedFromHere(id)
    await this.d.copyPicture(await readFile(file))
  }

  /** Saved once, as it looks then: after that, the same library item (while it is still there). */
  async save(id: string): Promise<number> {
    const c = this.item(id)
    if (c.savedId != null && getById(this.d.db, c.savedId)) return c.savedId
    await mkdir(this.d.folder, { recursive: true })
    let target = join(this.d.folder, `${clipName(c.at)}.png`)
    for (let n = 2; existsSync(target); n++)
      target = join(this.d.folder, `${clipName(c.at)} (${n}).png`)
    await copyFile(c.file, target)
    await utimes(target, new Date(c.at), new Date(c.at)) // taken when it was copied
    await this.d.libraryFolder(target)
    const until = Date.now() + (this.d.waitMs ?? 30_000)
    for (;;) {
      const m = getByPath(this.d.db, target)
      if (m) {
        this.d.keeper.markSaved(id, m.id)
        return m.id
      }
      if (Date.now() > until)
        throw new Error('The picture was saved, but picx couldn’t find it in the library yet.')
      await new Promise((r) => setTimeout(r, 200))
    }
  }

  async send(id: string): Promise<'waiting' | 'off'> {
    const sync = this.d.sync
    if (!sync?.isOn) return 'off'
    // the folder first: what is added after that is sent
    if (!sync.sends(this.d.folder)) sync.setFolder(this.d.folder, true)
    const mediaId = await this.save(id)
    sync.sendItem(mediaId)
    return 'waiting'
  }
}
