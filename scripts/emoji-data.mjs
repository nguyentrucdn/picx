// Builds src/renderer/src/editor/emoji.json from Unicode's emoji-test.txt
// (https://unicode.org/Public/emoji/latest/emoji-test.txt): fully-qualified emoji, with their CLDR short names,
// without skin-tone variants or ZWJ sequences.
// Usage: node scripts/emoji-data.mjs path/to/emoji-test.txt
import { readFileSync, writeFileSync } from 'fs'

const GROUPS = {
  'Smileys & Emotion': 'Smileys',
  'People & Body': 'People',
  'Animals & Nature': 'Animals',
  'Food & Drink': 'Food',
  'Travel & Places': 'Travel',
  Activities: 'Activities',
  Objects: 'Objects',
  Symbols: 'Symbols',
  Flags: 'Flags'
}
const out = []
let group = null
for (const line of readFileSync(process.argv[2], 'utf8').split('\n')) {
  const g = line.match(/^# group: (.+)$/)
  if (g) group = GROUPS[g[1]] ?? null
  const m = line.match(/^([0-9A-F ]+);\s*fully-qualified\s*#\s*(\S+)\s+E[\d.]+\s+(.+)$/)
  if (!m || !group) continue
  const cps = m[1].trim().split(' ').map((h) => parseInt(h, 16))
  if (cps.some((c) => c === 0x200d || (c >= 0x1f3fb && c <= 0x1f3ff))) continue
  out.push({ e: String.fromCodePoint(...cps), n: m[3].trim(), g: group })
}
writeFileSync('src/renderer/src/editor/emoji.json', JSON.stringify(out).replace(/\},\{/g, '},\n{') + '\n')
console.log(out.length, 'emoji')
