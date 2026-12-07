#!/usr/bin/env node
// Fake phone helper for tests: serves PICX_FAKE_PHONE_DIR as one phone over the helper protocol
// (src/main/phone/protocol.ts). Never shipped.
//   <dir>/device.json  {"key","name","kind"} absent → no phone connected
//   <dir>/locked, <dir>/untrusted           present → that state
//   <dir>/fail-after   N                    the helper exits (as if unplugged) during download number N+1
//   <dir>/hang                              calls are never answered (a phone that stopped responding)
//   <dir>/<phone folder>/<files>            the catalog; capture time = file mtime
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const dir = process.env.PICX_FAKE_PHONE_DIR
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const SPECIAL = new Set(['device.json', 'locked', 'untrusted', 'fail-after', 'hang'])

function device() {
  try {
    return JSON.parse(readFileSync(join(dir, 'device.json'), 'utf8'))
  } catch {
    return null
  }
}
const state = () => (existsSync(join(dir, 'untrusted')) ? 'untrusted' : existsSync(join(dir, 'locked')) ? 'locked' : 'ready')
function catalog() {
  const files = []
  const walk = (folder) => {
    for (const name of readdirSync(join(dir, folder)).sort()) {
      if (!folder && SPECIAL.has(name)) continue
      const s = statSync(join(dir, folder, name))
      if (s.isDirectory()) walk(folder ? `${folder}/${name}` : name)
      else if (folder) files.push({ folder, name, size: s.size, captured: Math.round(s.mtimeMs) })
    }
  }
  walk('')
  return files
}

let last = ''
let lastCatalog = ''
function poll() {
  const d = device()
  const now = d ? `${d.key}|${d.name}|${state()}` : ''
  if (now !== last) {
    if (last && !d) {
      const [key, name] = last.split('|')
      send({ event: 'device', key, name, state: 'gone' })
    }
    if (d) send({ event: 'device', key: d.key, name: d.name, kind: d.kind, state: state() })
    last = now
    lastCatalog = ''
  }
  if (d && state() === 'ready') {
    const c = JSON.stringify(catalog())
    if (c !== lastCatalog) {
      lastCatalog = c
      send({ event: 'catalog', key: d.key, files: JSON.parse(c) })
    }
  }
}
setInterval(poll, 100)
poll()

let downloads = 0
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (existsSync(join(dir, 'hang'))) return
  try {
    if (state() !== 'ready') throw new Error('phone is locked')
    if (method === 'download') {
      const src = join(dir, params.folder, params.name)
      const failAfter = existsSync(join(dir, 'fail-after')) ? Number(readFileSync(join(dir, 'fail-after'), 'utf8')) : Infinity
      if (downloads++ >= failAfter) {
        writeFileSync(params.dest, readFileSync(src).subarray(0, 10)) // half a file, then the cable is pulled
        process.exit(1)
      }
      copyFileSync(src, params.dest)
      send({ id, result: { size: statSync(params.dest).size } })
    } else if (method === 'delete') {
      const failed = []
      let deleted = 0
      for (const f of params.files) {
        try {
          unlinkSync(join(dir, f.folder, f.name))
          deleted++
        } catch (e) {
          failed.push({ ...f, error: String(e) })
        }
      }
      send({ id, result: { deleted, failed } })
    } else throw new Error(`unknown method ${method}`)
  } catch (e) {
    send({ id, error: e instanceof Error ? e.message : String(e) })
  }
})
