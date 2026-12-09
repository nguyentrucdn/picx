import { spawn, type ChildProcess } from 'child_process'
import { createHash } from 'crypto'
import { readdir, rm, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { createInterface } from 'readline'

/** Where copied pictures come from: the Mac helper, picx's own look at the clipboard, or (tests) files left in a folder. */
export type ClipSource =
  | { kind: 'helper'; command: string }
  | { kind: 'poll'; read: () => Promise<Buffer | null> }
  | { kind: 'folder'; dir: string }

/**
 * Watch the clipboard while on: each picture copied is handed to `onPicture` as a file, one at a time, then deleted.
 * What is on the clipboard when it starts isn't new.
 */
export class ClipWatcher {
  private child: ChildProcess | null = null
  private timer: NodeJS.Timeout | null = null
  private queue = Promise.resolve()
  private on = false
  private restarts = 0

  constructor(
    private source: ClipSource,
    private tempDir: string,
    private onPicture: (file: string) => Promise<unknown>,
    private every = { poll: 2000, folder: 200 }
  ) {}

  get running(): boolean {
    return this.on
  }

  start(): void {
    if (this.on) return
    this.on = true
    this.restarts = 0
    if (this.source.kind === 'helper') this.startHelper(this.source.command)
    else if (this.source.kind === 'poll') void this.startPolling(this.source.read)
    else void this.startFolder(this.source.dir)
  }

  stop(): void {
    this.on = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.child?.stdin?.end()
    this.child?.kill()
    this.child = null
  }

  private take(file: string): void {
    this.queue = this.queue.then(async () => {
      try {
        if (this.on) await this.onPicture(file)
      } catch {
        // one picture that can't be kept doesn't stop the others
      } finally {
        await this.removeOwn(file)
      }
    })
  }

  /** Only ever a file handed over: in its own temp folder, or (tests) the folder standing in for the clipboard. */
  private async removeOwn(file: string): Promise<void> {
    const mine = [this.tempDir, ...(this.source.kind === 'folder' ? [this.source.dir] : [])]
    if (mine.some((d) => dirname(file) === d)) await rm(file, { force: true })
  }

  private startHelper(command: string): void {
    const child = spawn(command, ['--watch-clipboard', this.tempDir], {
      stdio: ['pipe', 'pipe', 'ignore']
    })
    this.child = child
    createInterface({ input: child.stdout! }).on('line', (line) => {
      try {
        const m = JSON.parse(line) as { picture?: unknown }
        if (typeof m.picture === 'string' && m.picture.startsWith(this.tempDir))
          this.take(m.picture)
      } catch {
        // not a line for picx
      }
    })
    child.on('error', () => undefined)
    child.on('exit', () => {
      if (this.child !== child) return
      this.child = null
      // it stopped by itself: start it again, a few times
      if (this.on && this.restarts++ < 5)
        setTimeout(() => this.on && !this.child && this.startHelper(command), 2000)
    })
  }

  private async startPolling(read: () => Promise<Buffer | null>): Promise<void> {
    const hash = (b: Buffer | null): string | null =>
      b ? createHash('sha256').update(b).digest('hex') : null
    let last = hash(await read().catch(() => null))
    let n = 0
    let busy = false
    this.timer = setInterval(async () => {
      if (busy || !this.on) return
      busy = true
      try {
        const png = await read()
        const h = hash(png)
        if (png && h !== last) {
          const file = join(this.tempDir, `clip-${process.pid}-${n++}.png`)
          await writeFile(file, png)
          this.take(file)
        }
        last = h
      } catch {
        // the clipboard can be busy; next time
      } finally {
        busy = false
      }
    }, this.every.poll)
  }

  private async startFolder(dir: string): Promise<void> {
    // what is there already isn't new, as with the clipboard
    const taken = new Set<string>(await readdir(dir).catch(() => [] as string[]))
    this.timer = setInterval(async () => {
      for (const f of await readdir(dir).catch(() => [] as string[])) {
        if (taken.has(f) || f.startsWith('.')) continue
        taken.add(f)
        this.take(join(dir, f))
      }
    }, this.every.folder)
  }
}
