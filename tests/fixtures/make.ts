import { mkdir, mkdtemp, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import sharp from 'sharp'
import piexif from 'piexifjs'

export interface ExifSpec {
  DateTimeOriginal?: string
  Make?: string
  Model?: string
  Orientation?: number
}

export async function tmpDir(prefix = 'picx-'): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix))
}

export async function makeJpeg(
  path: string,
  opts: { width?: number; height?: number; color?: string; exif?: ExifSpec } = {}
): Promise<string> {
  const { width = 64, height = 48, color = '#3366cc', exif } = opts
  await mkdir(dirname(path), { recursive: true })
  const buf = await sharp({ create: { width, height, channels: 3, background: color } }).jpeg().toBuffer()
  if (!exif) {
    await writeFile(path, buf)
    return path
  }
  const zeroth: Record<number, unknown> = {}
  const ex: Record<number, unknown> = {}
  if (exif.Make) zeroth[piexif.ImageIFD.Make] = exif.Make
  if (exif.Model) zeroth[piexif.ImageIFD.Model] = exif.Model
  if (exif.Orientation) zeroth[piexif.ImageIFD.Orientation] = exif.Orientation
  if (exif.DateTimeOriginal) ex[piexif.ExifIFD.DateTimeOriginal] = exif.DateTimeOriginal
  const bytes = piexif.dump({ '0th': zeroth, Exif: ex })
  const out = piexif.insert(bytes, buf.toString('binary'))
  await writeFile(path, Buffer.from(out, 'binary'))
  return path
}

export async function makePng(path: string, width = 32, height = 32): Promise<string> {
  await mkdir(dirname(path), { recursive: true })
  await sharp({ create: { width, height, channels: 3, background: '#cc3366' } }).png().toFile(path)
  return path
}

/** Write raw bytes (or a string) to a file, creating parent dirs. */
export async function makeFile(path: string, content: string | Buffer = 'x'): Promise<string> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
  return path
}

// CLI: tsx tests/fixtures/make.ts --bulk 20000 <dir>
if (process.argv[2] === '--bulk') {
  const count = Number(process.argv[3])
  const dir = process.argv[4]
  ;(async () => {
    const colors = ['#336699', '#993366', '#669933', '#cc9933', '#3399cc']
    for (let i = 0; i < count; i++) {
      const d = new Date(2020, 0, 1 + Math.floor(i / 20), 8 + (i % 12), i % 60)
      const p = (n: number) => String(n).padStart(2, '0')
      const dto = `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`
      await makeJpeg(join(dir, String(d.getFullYear()), `IMG_${String(i).padStart(6, '0')}.jpg`), {
        width: 640, height: 480, color: colors[i % colors.length], exif: { DateTimeOriginal: dto }
      })
    }
    console.log(`made ${count} files in ${dir}`)
  })()
}
