// Build the macOS phone helper (native/phone-mac) as a universal binary (arm64 + x86_64) into native/phone-mac/dist.
// Needs the Xcode Command Line Tools. Minimum macOS 13 (the current toolchain cannot link Intel for macOS 12). No-op on other platforms (no phone support there yet).
import { execFileSync } from 'child_process'
import { mkdirSync } from 'fs'
import { join, resolve } from 'path'

if (process.platform !== 'darwin') {
  console.log('phone helper: macOS only, skipped')
  process.exit(0)
}
const dir = resolve('native/phone-mac')
const out = join(dir, 'dist')
mkdirSync(out, { recursive: true })
const slices = ['arm64', 'x86_64'].map((arch) => {
  const bin = join(out, `picx-phone-${arch}`)
  execFileSync('xcrun', ['swiftc', '-O', '-target', `${arch}-apple-macos13`, join(dir, 'main.swift'), join(dir, 'video.swift'), join(dir, 'clipboard.swift'), '-o', bin], { stdio: 'inherit' })
  return bin
})
execFileSync('lipo', ['-create', ...slices, '-output', join(out, 'picx-phone')], { stdio: 'inherit' })
console.log(`phone helper: ${join(out, 'picx-phone')}`)
