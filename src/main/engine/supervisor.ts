import { spawn } from 'child_process'
import { EventEmitter } from 'events'
import { existsSync } from 'fs'
import { join } from 'path'
import { findUp } from '../util/projectRoot'
import { RpcClient } from './rpc'

export interface EngineCommand {
  cmd: string
  args: string[]
  env: Record<string, string>
}

export interface EngineEvent {
  event: 'progress' | 'groups' | 'idle' | 'error'
  phase?: 'analyzing' | 'people' | 'grouping'
  done?: number
  total?: number
  current?: number | null
  count?: number
  message?: string
}

export function resolveEngineCommand(o: {
  packaged: boolean
  resourcesPath: string
  appPath: string
  env: Record<string, string | undefined>
}): EngineCommand | null {
  if (o.env.PICX_ENGINE_CMD) {
    const [cmd, ...args] = JSON.parse(o.env.PICX_ENGINE_CMD) as string[]
    return { cmd, args, env: {} }
  }
  if (o.packaged) {
    const exe = join(o.resourcesPath, 'engine', process.platform === 'win32' ? 'picx-engine.exe' : 'picx-engine')
    const models = join(o.resourcesPath, 'engine-models')
    const complete = MODEL_FILES.every((f) => existsSync(join(models, f)))
    return existsSync(exe) && complete ? { cmd: exe, args: ['--models', models], env: {} } : null
  }
  // In development the app path may be out/main (electron <script>) or the repo root (electron .).
  const project = join(findUp(o.appPath, join('engine', 'pyproject.toml')), 'engine')
  return {
    cmd: 'uv',
    args: ['run', '--project', project, 'python', '-m', 'picx_engine', '--models', join(project, 'models')],
    env: {}
  }
}

/** Model files the engine needs (mirrors engine MODEL_FILES). */
export const MODEL_FILES = ['clip_vision_q.onnx', 'yunet.onnx', 'face_landmarks.onnx', 'face_blendshapes.onnx']
/** Engine exit code for unusable models: analysis is unavailable, retrying cannot help. */
export const EXIT_MODELS_BROKEN = 3

const CRASH_WINDOW_MS = 2 * 60_000
const MAX_CRASHES = 3

/**
 * Starts the engine on demand, relays its events ('event'), and recovers from crashes: the file being
 * processed is skipped on restart and the interrupted analyze request is re-issued. After 3 crashes in
 * 2 minutes the engine is marked unavailable ('unavailable').
 */
export class EngineSupervisor extends EventEmitter {
  available = true
  private client: RpcClient | null = null
  private skip = new Set<number>()
  /** Photos that crashed the engine while finding people: their ordinary analysis is fine. */
  private skipFaces = new Set<number>()
  private peopleCrashes = 0
  private findingPeople = false
  private crashes: number[] = []
  private current: number | null = null
  private running = false
  private lastAnalyze: Record<string, unknown> | null = null
  private lastStderr: string[] = []
  private disposed = false

  constructor(
    private opts: { command: EngineCommand | null; dbPath: string; cacheDir: string; backoffMs?: number[] }
  ) {
    super()
    if (!opts.command) this.available = false
  }

  get skipped(): number[] {
    return [...this.skip].sort((a, b) => a - b)
  }

  get isRunning(): boolean {
    return !!this.client && !this.client.exited
  }

  stderrTail(): string[] {
    return this.client ? this.client.stderrTail() : this.lastStderr
  }

  async call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const c = this.ensure()
    if (method === 'analyze') {
      // Full runs carry a start time so a restart after a crash resumes rather than redoing finished photos.
      if (params.mode === 'full' && params.since == null) params = { ...params, since: Date.now() }
      this.lastAnalyze = params
    }
    return c.call<T>(method, params)
  }

  /** Only talk to an engine that is already running (pause/resume/cancel need not start one). */
  async callIfRunning<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T | null> {
    if (!this.isRunning) return null
    return this.client!.call<T>(method, params)
  }

  private ensure(): RpcClient {
    if (!this.available || this.disposed) throw new Error('engine unavailable')
    if (this.client && !this.client.exited) return this.client
    const { cmd, args, env } = this.opts.command!
    const full = [...args, '--db', this.opts.dbPath, '--cache-dir', this.opts.cacheDir]
    if (this.skip.size) full.push('--skip', this.skipped.join(','))
    if (this.skipFaces.size) full.push('--skip-faces', [...this.skipFaces].join(','))
    if (this.peopleCrashes >= MAX_CRASHES) full.push('--no-people')
    const proc = spawn(cmd, full, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const client = new RpcClient(proc)
    this.client = client
    client.on('event', (e: EngineEvent) => this.onEvent(e))
    client.on('exit', (code: number) => this.onExit(client, code))
    return client
  }

  private onEvent(e: EngineEvent): void {
    if (e.event === 'progress') {
      this.running = true
      this.current = e.phase === 'grouping' ? null : (e.current ?? null)
      this.findingPeople = e.phase === 'people'
    } else if (e.event === 'groups' || e.event === 'idle') {
      this.running = false
      this.current = null
      if (e.event === 'groups') this.lastAnalyze = null
    }
    this.emit('event', e)
  }

  private onExit(client: RpcClient, code: number): void {
    this.lastStderr = client.stderrTail()
    if (this.client === client) this.client = null
    const crashed = code !== 0 && (this.running || this.lastAnalyze != null)
    this.running = false
    this.emit('exit', code)
    if (code === EXIT_MODELS_BROKEN) {
      this.available = false
      this.emit('unavailable')
      return
    }
    if (!crashed || this.disposed) return
    const people = this.findingPeople
    if (this.current != null) (people ? this.skipFaces : this.skip).add(this.current)
    this.current = null
    this.findingPeople = false
    const again = (n: number): void => {
      const backoff = this.opts.backoffMs ?? [1000, 5000, 30_000]
      setTimeout(() => {
        if (this.disposed || !this.available || !this.lastAnalyze) return
        this.call('analyze', this.lastAnalyze).catch(() => undefined)
      }, backoff[n - 1] ?? backoff[backoff.length - 1])
    }
    // Trouble finding people never takes the rest of the analysis down with it.
    if (people) return again(++this.peopleCrashes)
    const now = Date.now()
    this.crashes = [...this.crashes.filter((t) => now - t < CRASH_WINDOW_MS), now]
    if (this.crashes.length >= MAX_CRASHES) {
      this.available = false
      this.emit('unavailable')
      return
    }
    again(this.crashes.length)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (this.client && !this.client.exited) {
      await Promise.race([this.client.call('shutdown').catch(() => undefined), new Promise((r) => setTimeout(r, 1000))])
      this.client?.kill()
    }
  }
}
