// Smoke-test packaged apps: with each app's own executable, load its bundled sharp (native module for
// that architecture) and start its bundled CV engine. Catches wrong-architecture binaries before release.
// Usage: node scripts/check-packaged-app.mjs [distDir]
import { spawnSync } from 'child_process'
import { existsSync, mkdtempSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const dist = resolve(process.argv[2] ?? 'dist')
const apps = []
for (const d of existsSync(dist) ? readdirSync(dist) : []) {
  const dir = join(dist, d)
  if (/^mac/.test(d)) {
    for (const a of readdirSync(dir).filter((f) => f.endsWith('.app'))) {
      const app = join(dir, a)
      const name = a.replace(/\.app$/, '')
      apps.push({ exe: join(app, 'Contents', 'MacOS', name), res: join(app, 'Contents', 'Resources'), engine: 'picx-engine' })
    }
  } else if (/-unpacked$/.test(d)) {
    const win = existsSync(join(dir, 'picx.exe'))
    apps.push({ exe: join(dir, win ? 'picx.exe' : 'picx'), res: join(dir, 'resources'), engine: win ? 'picx-engine.exe' : 'picx-engine' })
  }
}
if (!apps.length) {
  console.error(`check-packaged-app: no packaged app found in ${dist}`)
  process.exit(2)
}
let failed = false
for (const a of apps) {
  const sharpDir = join(a.res, 'app.asar', 'node_modules', 'sharp') // resolved like the app does (native parts unpacked)
  const r = spawnSync(a.exe, ['-e', `const s=require(${JSON.stringify(sharpDir)});s({create:{width:2,height:2,channels:3,background:'#000'}}).png().toBuffer().then(()=>process.exit(0),e=>{console.error(e.message);process.exit(1)})`], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 60_000
  })
  const engine = spawnSync(join(a.res, 'engine', a.engine), ['--help'], { encoding: 'utf8', timeout: 120_000 })
  // content search and face recognition work: their models, the tokenizer and its native module are all bundled
  const tmp = mkdtempSync(join(tmpdir(), 'picx-check-'))
  const text = spawnSync(join(a.res, 'engine', a.engine), ['--db', join(tmp, 'x.db'), '--cache-dir', tmp, '--models', join(a.res, 'engine-models')], {
    input:
      '{"id":1,"method":"embed","params":{"text":"bãi biển Á 🎂"}}\n' +
      JSON.stringify({ id: 2, method: 'check_faces', params: { photo: resolve('engine/tests/fixtures/face.jpg') } }) +
      '\n',
    encoding: 'utf8',
    timeout: 120_000
  })
  let textErr = null
  try {
    const [answer, faces] = text.stdout.trim().split('\n').map((l) => JSON.parse(l))
    if (faces?.result?.faces !== 1) textErr = `face recognition: ${faces?.error ?? 'no answer'}`
    if (Buffer.from(answer.result?.embedding ?? '', 'base64').length !== 512 * 4) textErr = answer.error ?? 'no embedding'
  } catch {
    textErr = text.stderr?.trim().split('\n').slice(-1)[0] || text.error?.message || 'no answer'
  }
  // macOS: the iPhone helper is bundled and runs (universal binary, so on both architectures)
  const mac = a.engine === 'picx-engine' && a.res.endsWith(join('Contents', 'Resources'))
  const phone = mac ? spawnSync(join(a.res, 'phone', 'picx-phone'), ['--self-test'], { encoding: 'utf8', timeout: 30_000 }) : null
  const phoneOk = !phone || (phone.status === 0 && phone.stdout.includes('"event":"catalog"'))
  const ok = r.status === 0 && engine.status === 0 && !textErr && phoneOk
  failed ||= !ok
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${a.exe}`)
  if (r.status !== 0) console.log('     sharp:', (r.stderr || r.error?.message || '').trim().split('\n').filter((l) => /Error|error/.test(l)).slice(0, 2).join(' / '))
  if (textErr) console.log(`     content search or faces: ${textErr}`)
  if (!phoneOk) console.log(`     phone helper: ${(phone?.stderr || phone?.error?.message || 'missing').trim().split('\n').slice(-1)[0]}`)
  if (engine.status !== 0) console.log(`     engine: ${(engine.stderr || engine.error?.message || '').trim().split('\n').slice(-1)[0]}`)
}
process.exit(failed ? 1 : 0)
