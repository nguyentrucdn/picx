// Speaks the engine protocol for supervisor tests.
// env FAKE_IDS="1,2,3" (ids to "analyse"), FAKE_CRASH_ON=<id> (exit 139 when about to process it unless skipped),
// FAKE_ALWAYS_CRASH=1 (crash on every analyze). FAKE_HITS=<json> (search result), FAKE_SEARCH_EXITS=<n> (exit on the
// first n searches, counted in the file FAKE_STATE), FAKE_NO_TEXT=1 (no text model).
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { createInterface } from 'readline'

const args = process.argv.slice(2)
const skipArg = args.indexOf('--skip')
const skip = new Set(skipArg >= 0 ? args[skipArg + 1].split(',').filter(Boolean).map(Number) : [])
const list = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1].split(',').filter(Boolean).map(Number) : [])
const skipFaces = list('--skip-faces')
const noPeople = args.includes('--no-people')
const ids = (process.env.FAKE_IDS ?? '1,2,3').split(',').map(Number)
const crashOn = process.env.FAKE_CRASH_ON ? Number(process.env.FAKE_CRASH_ON) : null
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n')
process.stderr.write(`fake engine started skip=${[...skip]}\n`)

let lastAnalyze = null
const rl = createInterface({ input: process.stdin })
rl.on('line', async (line) => {
  const req = JSON.parse(line)
  if (req.method === 'analyze') {
    lastAnalyze = req.params
    if (process.env.FAKE_MODELS_BROKEN) {
      out({ id: req.id, result: { queued: 1 } })
      out({ event: 'error', fatal: true, message: 'model missing' })
      process.exit(3)
    }
    const todo = ids.filter((i) => !skip.has(i) && !skipFaces.includes(i) && !noPeople)
    out({ id: req.id, result: { queued: todo.length } })
    for (const [n, id] of todo.entries()) {
      out({ event: 'progress', phase: process.env.FAKE_PHASE ?? 'analyzing', done: n, total: todo.length, current: id })
      await new Promise((r) => setTimeout(r, 10))
      if (process.env.FAKE_ALWAYS_CRASH || id === crashOn) process.exit(139)
    }
    out({ event: 'progress', phase: 'grouping', done: 0, total: 0, current: null })
    out({ event: 'groups', count: 1 })
  } else if (req.method === 'search' || req.method === 'embed') {
    const n = process.env.FAKE_STATE && existsSync(process.env.FAKE_STATE) ? Number(readFileSync(process.env.FAKE_STATE, 'utf8')) : 0
    if (req.method === 'search' && n < Number(process.env.FAKE_SEARCH_EXITS ?? 0)) {
      writeFileSync(process.env.FAKE_STATE, String(n + 1))
      process.exit(1)
    }
    if (process.env.FAKE_NO_TEXT) out({ id: req.id, error: 'TextUnavailable: FileNotFoundError' })
    else if (req.method === 'embed') out({ id: req.id, result: { embedding: Buffer.from([1, 2, 3, 4]).toString('base64') } })
    else out({ id: req.id, result: { hits: JSON.parse(process.env.FAKE_HITS ?? '[]'), unanalyzed: 3 } })
  } else if (req.method === 'status') out({ id: req.id, result: { state: 'idle', done: 0, total: 0, skip: [...skip], skipFaces, lastAnalyze } })
  else if (req.method === 'shutdown') {
    out({ id: req.id, result: {} })
    process.exit(0)
  } else out({ id: req.id, result: {} })
})
