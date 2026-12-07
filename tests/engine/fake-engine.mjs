// Speaks the engine protocol for supervisor tests.
// env FAKE_IDS="1,2,3" (ids to "analyse"), FAKE_CRASH_ON=<id> (exit 139 when about to process it unless skipped),
// FAKE_ALWAYS_CRASH=1 (crash on every analyze).
import { createInterface } from 'readline'

const args = process.argv.slice(2)
const skipArg = args.indexOf('--skip')
const skip = new Set(skipArg >= 0 ? args[skipArg + 1].split(',').filter(Boolean).map(Number) : [])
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
    const todo = ids.filter((i) => !skip.has(i))
    out({ id: req.id, result: { queued: todo.length } })
    for (const [n, id] of todo.entries()) {
      out({ event: 'progress', phase: 'analyzing', done: n, total: todo.length, current: id })
      await new Promise((r) => setTimeout(r, 10))
      if (process.env.FAKE_ALWAYS_CRASH || id === crashOn) process.exit(139)
    }
    out({ event: 'progress', phase: 'grouping', done: 0, total: 0, current: null })
    out({ event: 'groups', count: 1 })
  } else if (req.method === 'status') out({ id: req.id, result: { state: 'idle', done: 0, total: 0, skip: [...skip], lastAnalyze } })
  else if (req.method === 'shutdown') {
    out({ id: req.id, result: {} })
    process.exit(0)
  } else out({ id: req.id, result: {} })
})
