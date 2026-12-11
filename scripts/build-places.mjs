// Make resources/places/places.tsv.gz, the offline list of places picx names photos' locations with, from GeoNames
// (https://www.geonames.org, CC BY 4.0): towns of 1,000 people or more, their regions and countries. Development only:
//
//   node scripts/build-places.mjs [download-dir]
//
// Needs `unzip`. Lines: `C<TAB>code<TAB>country`, `A<TAB>code.region<TAB>region`, then one town per line:
// `latitude<TAB>longitude<TAB>name<TAB>country code<TAB>region code<TAB>size` (coordinates to 4 places: about 10 m;
// size: the number of digits of its population, so a city wins over a part of it nearby).
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { gzipSync } from 'zlib'

const BASE = 'https://download.geonames.org/export/dump/'
const dir = process.argv[2] ?? join(process.cwd(), '.geonames')
mkdirSync(dir, { recursive: true })
for (const f of ['cities1000.zip', 'admin1CodesASCII.txt', 'countryInfo.txt']) {
  if (existsSync(join(dir, f))) continue
  const res = await fetch(BASE + f, { headers: { 'user-agent': 'picx-build-places' } })
  if (!res.ok) throw new Error(`${f}: ${res.status}`)
  writeFileSync(join(dir, f), Buffer.from(await res.arrayBuffer()))
}
execFileSync('unzip', ['-o', '-q', join(dir, 'cities1000.zip'), '-d', dir])

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- plain JavaScript
function tsv(f) {
  return readFileSync(join(dir, f), 'utf8')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split('\t'))
}
const out = []
for (const c of tsv('countryInfo.txt')) out.push(`C\t${c[0]}\t${c[4]}`)
for (const a of tsv('admin1CodesASCII.txt')) out.push(`A\t${a[0]}\t${a[1]}`)
let towns = 0
for (const c of tsv('cities1000.txt')) {
  // populated places only (not abandoned, historical or destroyed ones, nor parts of a city)
  if (c[6] !== 'P' || ['PPLH', 'PPLQ', 'PPLW', 'PPLCH', 'PPLX'].includes(c[7])) continue
  const size = Math.max(1, String(Math.max(0, +c[14] || 0)).length)
  out.push([(+c[4]).toFixed(4), (+c[5]).toFixed(4), c[1], c[8], c[10], size].join('\t'))
  towns++
}
const file = join(process.cwd(), 'resources', 'places', 'places.tsv.gz')
mkdirSync(join(process.cwd(), 'resources', 'places'), { recursive: true })
writeFileSync(file, gzipSync(out.join('\n') + '\n', { level: 9 }))
console.log(`${towns} towns, ${readFileSync(file).length} bytes: ${file}`)
