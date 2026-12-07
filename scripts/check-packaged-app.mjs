// Smoke-test packaged apps: with each app's own executable, load its bundled sharp (native module for
// that architecture) and start its bundled CV engine. Catches wrong-architecture binaries before release.
// Usage: node scripts/check-packaged-app.mjs [distDir]
import { spawnSync } from 'child_process'
import { existsSync, readdirSync } from 'fs'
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
  // macOS: the iPhone helper is bundled and runs (universal binary, so on both architectures)
  const mac = a.engine === 'picx-engine' && a.res.endsWith(join('Contents', 'Resources'))
  const phone = mac ? spawnSync(join(a.res, 'phone', 'picx-phone'), ['--self-test'], { encoding: 'utf8', timeout: 30_000 }) : null
  const phoneOk = !phone || (phone.status === 0 && phone.stdout.includes('"event":"catalog"'))
  const ok = r.status === 0 && engine.status === 0 && phoneOk
  failed ||= !ok
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${a.exe}`)
  if (r.status !== 0) console.log('     sharp:', (r.stderr || r.error?.message || '').trim().split('\n').filter((l) => /Error|error/.test(l)).slice(0, 2).join(' / '))
  if (!phoneOk) console.log(`     phone helper: ${(phone?.stderr || phone?.error?.message || 'missing').trim().split('\n').slice(-1)[0]}`)
  if (engine.status !== 0) console.log(`     engine: ${(engine.stderr || engine.error?.message || '').trim().split('\n').slice(-1)[0]}`)
}
process.exit(failed ? 1 : 0)
