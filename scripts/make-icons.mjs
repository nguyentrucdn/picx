// Render the app icon (build/icon-src/icon.svg) to every format the builds need:
// build/icon.png (1024), resources/icon.png (512, Linux window icon), build/icon.icns (macOS, via iconutil),
// build/icon.ico (Windows, PNG entries 16–256). Usage: node scripts/make-icons.mjs
import { execFileSync } from 'child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import sharp from 'sharp'

const svg = 'build/icon-src/icon.svg'
const png = (size) => sharp(svg, { density: Math.max(72, (72 * size) / 1024) * 4 }).resize(size, size).png().toBuffer()

writeFileSync('build/icon.png', await png(1024))
writeFileSync('resources/icon.png', await png(512))

// Windows .ico: a directory of PNG images
const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const images = await Promise.all(icoSizes.map(png))
const header = Buffer.alloc(6 + 16 * images.length)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(images.length, 4)
let offset = header.length
images.forEach((img, i) => {
  const e = 6 + 16 * i
  header.writeUInt8(icoSizes[i] % 256, e)
  header.writeUInt8(icoSizes[i] % 256, e + 1)
  header.writeUInt16LE(1, e + 4) // planes
  header.writeUInt16LE(32, e + 6) // bits per pixel
  header.writeUInt32LE(img.length, e + 8)
  header.writeUInt32LE(offset, e + 12)
  offset += img.length
})
writeFileSync('build/icon.ico', Buffer.concat([header, ...images]))

// macOS .icns (needs iconutil, macOS only)
if (process.platform === 'darwin') {
  const dir = join(mkdtempSync(join(tmpdir(), 'picx-icon-')), 'icon.iconset')
  execFileSync('mkdir', ['-p', dir])
  for (const s of [16, 32, 128, 256, 512]) {
    writeFileSync(join(dir, `icon_${s}x${s}.png`), await png(s))
    writeFileSync(join(dir, `icon_${s}x${s}@2x.png`), await png(s * 2))
  }
  execFileSync('iconutil', ['-c', 'icns', dir, '-o', 'build/icon.icns'])
  rmSync(dir, { recursive: true, force: true })
} else console.log('make-icons: skipped icon.icns (needs macOS)')
console.log('make-icons: done')
