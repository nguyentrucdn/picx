import type { ChildProcess } from 'child_process'
import { EventEmitter } from 'events'
import { createInterface } from 'readline'

const STDERR_LINES = 200

/** Newline-delimited JSON-RPC client over a child process's stdio. Emits 'event' and 'exit'. */
export class RpcClient extends EventEmitter {
  private nextId = 1
  private pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>()
  private stderr: string[] = []
  exited = false

  constructor(private proc: ChildProcess) {
    super()
    // An engine that exits or closes its input makes writes fail with EPIPE; without a listener Node
    // would raise it as an uncaught exception in the main process.
    proc.stdin!.on('error', (err) => this.failAll(err))
    createInterface({ input: proc.stdout! }).on('line', (line) => this.onLine(line))
    createInterface({ input: proc.stderr! }).on('line', (line) => {
      this.stderr.push(line)
      if (this.stderr.length > STDERR_LINES) this.stderr.shift()
    })
    proc.on('exit', (code, signal) => {
      this.exited = true
      const err = new Error(`engine exited (${code ?? signal})`)
      for (const p of this.pending.values()) p.reject(err)
      this.pending.clear()
      this.emit('exit', code ?? (signal ? 128 : 1))
    })
    proc.on('error', (err) => {
      this.exited = true
      for (const p of this.pending.values()) p.reject(err)
      this.pending.clear()
      this.emit('exit', 1)
    })
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (this.exited || !this.proc.stdin!.writable) return Promise.reject(new Error('engine not running'))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.proc.stdin!.write(JSON.stringify({ id, method, params }) + '\n', (err) => {
        if (err && this.pending.has(id)) {
          this.pending.delete(id)
          reject(err)
        }
      })
    })
  }

  private failAll(err: Error): void {
    for (const p of this.pending.values()) p.reject(err)
    this.pending.clear()
  }

  stderrTail(): string[] {
    return [...this.stderr]
  }

  kill(): void {
    if (!this.exited) this.proc.kill()
  }

  private onLine(line: string): void {
    let msg: { id?: number; result?: unknown; error?: string; event?: string }
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (msg.id != null && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id)!
      this.pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error))
      else p.resolve(msg.result)
    } else if (msg.event) this.emit('event', msg)
  }
}
