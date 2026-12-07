import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import sharp from 'sharp'
import { expect, test } from 'vitest'

const MAIN = join(__dirname, '../../src/main')
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]))

// libvips keeps recently read files open in its cache; on Windows an open file can't be overwritten, renamed or
// trashed, so picx would block the user's own edits to their photos while it runs.
test('loading the image pipeline turns off the sharp cache (no files held open)', async () => {
  await import('../../src/main/thumbs/render')
  expect(sharp.cache().files.max).toBe(0)
})

test('main-process code gets sharp only through imaging.ts', () => {
  const direct = files(MAIN)
    .filter((f) => /\.tsx?$/.test(f) && !f.endsWith('imaging.ts'))
    .filter((f) => /from 'sharp'/.test(readFileSync(f, 'utf8')))
  expect(direct).toEqual([])
})
