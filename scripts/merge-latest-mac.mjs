// Merge the latest-mac.yml files written by the per-architecture macOS release jobs into one, so the
// in-app updater sees both the arm64 and the x64 zip. Usage: node scripts/merge-latest-mac.mjs out.yml in1.yml in2.yml
import { readFileSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import yaml from 'js-yaml'

export function mergeLatestMac(texts) {
  const docs = texts.map((t) => yaml.load(t))
  const version = docs[0].version
  if (docs.some((d) => d.version !== version)) throw new Error(`latest-mac.yml version mismatch: ${docs.map((d) => d.version).join(', ')}`)
  const files = []
  for (const d of docs) for (const f of d.files ?? []) if (!files.some((x) => x.url === f.url)) files.push(f)
  // legacy top-level path/sha512, read only by old updaters: point at the x64 zip
  const legacy = docs.find((d) => typeof d.path === 'string' && !/arm64/.test(d.path)) ?? docs[0]
  const releaseDate = docs.map((d) => d.releaseDate).filter(Boolean).sort().at(-1)
  return { version, files, path: legacy.path, sha512: legacy.sha512, releaseDate }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [out, ...inputs] = process.argv.slice(2)
  if (!out || inputs.length < 1) {
    console.error('usage: merge-latest-mac.mjs out.yml in1.yml [in2.yml …]')
    process.exit(2)
  }
  writeFileSync(out, yaml.dump(mergeLatestMac(inputs.map((p) => readFileSync(p, 'utf8'))), { lineWidth: -1 }))
  console.log(`merged ${inputs.length} files into ${out}`)
}
