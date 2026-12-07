import { mkdtempSync, mkdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, test } from 'vitest'
import { EngineSupervisor, resolveEngineCommand, type EngineEvent } from '../../src/main/engine/supervisor'

const FAKE = join(__dirname, 'fake-engine.mjs')
let sup: EngineSupervisor | undefined
afterEach(async () => {
  await sup?.dispose()
  sup = undefined
})

function make(env: Record<string, string> = {}): { sup: EngineSupervisor; events: EngineEvent[] } {
  const events: EngineEvent[] = []
  sup = new EngineSupervisor({
    command: { cmd: process.execPath, args: [FAKE], env },
    dbPath: '/tmp/x.db',
    cacheDir: '/tmp/cache',
    backoffMs: [20, 20, 20]
  })
  sup.on('event', (e: EngineEvent) => events.push(e))
  return { sup, events }
}

const waitFor = async (cond: () => boolean, ms = 5000): Promise<void> => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 20))
  }
}

describe('EngineSupervisor', () => {
  test('round-trips calls and relays events', async () => {
    const { sup, events } = make()
    expect(await sup.call('analyze', { ids: null, mode: 'auto', foreground: true })).toEqual({ queued: 3 })
    await waitFor(() => events.some((e) => e.event === 'groups'))
    expect(events.filter((e) => e.event === 'progress' && e.phase === 'analyzing').map((e) => e.current)).toEqual([1, 2, 3])
  })

  test('a photo that crashes the engine while finding people is skipped only there', async () => {
    const { sup, events } = make({ FAKE_CRASH_ON: '2', FAKE_PHASE: 'people' })
    await sup.call('analyze', { ids: null, mode: 'auto', foreground: true })
    await waitFor(() => events.some((e) => e.event === 'groups'))
    expect(sup.skipped).toEqual([])
    expect(await sup.call('status')).toMatchObject({ skip: [], skipFaces: [2] })
  })

  test('crashing again and again while finding people only turns that off', async () => {
    const { sup, events } = make({ FAKE_ALWAYS_CRASH: '1', FAKE_PHASE: 'people' })
    await sup.call('analyze', { ids: null, mode: 'auto', foreground: true })
    await waitFor(() => events.some((e) => e.event === 'groups'), 15_000)
    expect(sup.available).toBe(true)
  })

  test('a crash restarts the engine with the crashing file skipped and finishes the run', async () => {
    const { sup, events } = make({ FAKE_CRASH_ON: '2' })
    await sup.call('analyze', { ids: null, mode: 'auto', foreground: true })
    await waitFor(() => events.some((e) => e.event === 'groups'))
    expect(sup.skipped).toEqual([2])
    expect(await sup.call('status')).toMatchObject({ skip: [2] })
    expect(sup.available).toBe(true)
  })

  test('a full run interrupted by a crash resumes with a cutoff instead of starting over', async () => {
    const { sup, events } = make({ FAKE_CRASH_ON: '2' })
    const before = Date.now()
    await sup.call('analyze', { ids: null, mode: 'full', foreground: true })
    await waitFor(() => events.some((e) => e.event === 'groups'))
    const st = (await sup.call('status')) as { lastAnalyze: { mode: string; since: number } }
    expect(st.lastAnalyze.mode).toBe('full')
    expect(st.lastAnalyze.since).toBeGreaterThanOrEqual(before)
  })

  test('repeated crashes mark the engine unavailable', async () => {
    const { sup } = make({ FAKE_ALWAYS_CRASH: '1', FAKE_IDS: '1,2,3,4,5,6' })
    let unavailable = false
    sup.on('unavailable', () => (unavailable = true))
    await sup.call('analyze', { ids: null, mode: 'auto', foreground: true })
    await waitFor(() => unavailable)
    expect(sup.available).toBe(false)
    await expect(sup.call('status')).rejects.toThrow(/unavailable/)
  })

  test('broken models (exit 3) make the engine unavailable at once, without retries', async () => {
    const { sup } = make({ FAKE_MODELS_BROKEN: '1' })
    let unavailable = false
    let exits = 0
    sup.on('unavailable', () => (unavailable = true))
    sup.on('exit', () => exits++)
    await sup.call('analyze', { ids: null, mode: 'auto', foreground: true })
    await waitFor(() => unavailable)
    await new Promise((r) => setTimeout(r, 200))
    expect(exits).toBe(1)
    expect(sup.available).toBe(false)
    expect(sup.skipped).toEqual([])
  })

  test('stderr is kept for diagnostics', async () => {
    const { sup } = make()
    await sup.call('status')
    await waitFor(() => sup.stderrTail().some((l) => l.includes('fake engine started')))
  })
})

describe('resolveEngineCommand', () => {
  test('PICX_ENGINE_CMD wins', () => {
    const c = resolveEngineCommand({ packaged: true, resourcesPath: '/r', appPath: '/a', env: { PICX_ENGINE_CMD: '["python","-m","x"]' } })
    expect(c).toMatchObject({ cmd: 'python', args: ['-m', 'x'] })
  })

  test('packaged app uses the bundled binary and models, or null when either is missing', () => {
    const r = mkdtempSync(join(tmpdir(), 'res-'))
    expect(resolveEngineCommand({ packaged: true, resourcesPath: r, appPath: '/a', env: {} })).toBeNull()
    mkdirSync(join(r, 'engine'))
    const exe = join(r, 'engine', process.platform === 'win32' ? 'picx-engine.exe' : 'picx-engine')
    writeFileSync(exe, '')
    mkdirSync(join(r, 'engine-models'))
    expect(resolveEngineCommand({ packaged: true, resourcesPath: r, appPath: '/a', env: {} })).toBeNull()
    for (const f of ['clip_vision_q.onnx', 'yunet.onnx', 'face_landmarks.onnx', 'face_blendshapes.onnx'])
      writeFileSync(join(r, 'engine-models', f), 'x')
    expect(resolveEngineCommand({ packaged: true, resourcesPath: r, appPath: '/a', env: {} })).toEqual({
      cmd: exe,
      args: ['--models', join(r, 'engine-models')],
      env: {}
    })
  })

  test('development runs the engine through uv', () => {
    expect(resolveEngineCommand({ packaged: false, resourcesPath: '/r', appPath: '/app', env: {} })).toEqual({
      cmd: 'uv',
      args: ['run', '--project', join('/app', 'engine'), 'python', '-m', 'picx_engine', '--models', join('/app', 'engine', 'models')],
      env: {}
    })
  })
})

describe('missing engine', () => {
  test('a supervisor without a command is unavailable and rejects calls', async () => {
    const s = new EngineSupervisor({ command: null, dbPath: '/x', cacheDir: '/y' })
    expect(s.available).toBe(false)
    await expect(s.call('status')).rejects.toThrow(/unavailable/)
    expect(await s.callIfRunning('pause')).toBeNull()
  })
})

describe('resolveEngineCommand in development from a nested app path', () => {
  test('finds the engine project by walking up from out/main', () => {
    const root = mkdtempSync(join(tmpdir(), 'proj-'))
    mkdirSync(join(root, 'engine'), { recursive: true })
    writeFileSync(join(root, 'engine', 'pyproject.toml'), '')
    mkdirSync(join(root, 'out', 'main'), { recursive: true })
    const c = resolveEngineCommand({ packaged: false, resourcesPath: '/r', appPath: join(root, 'out', 'main'), env: {} })
    expect(c?.args.slice(0, 3)).toEqual(['run', '--project', join(root, 'engine')])
  })
})
