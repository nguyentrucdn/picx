// electron-builder hook: recompress the finished .dmg with LZMA (about 15% smaller; macOS 10.15+), which
// electron-builder can't choose itself.
import { execFileSync } from 'child_process'
import { renameSync } from 'fs'

export default function shrinkDmg({ artifactPaths }) {
  for (const dmg of artifactPaths.filter((p) => p.endsWith('.dmg'))) {
    const small = dmg.replace(/\.dmg$/, '.lzma.dmg')
    execFileSync('hdiutil', ['convert', dmg, '-format', 'ULMO', '-ov', '-quiet', '-o', small])
    renameSync(small, dmg)
  }
  return []
}
