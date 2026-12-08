import { access, writeFile } from 'fs/promises'
import { basename, dirname, extname, join } from 'path'
import sharp from '../imaging'

const two = (n: number): string => String(n).padStart(2, '0')

/** Save a frame of a video (PNG bytes) as a JPEG beside it, dated when that moment was filmed. Never overwrites. */
export async function saveFrame(video: string, png: Buffer, takenAt: number, atMs: number): Promise<string> {
  const s = Math.floor(atMs / 1000)
  const stem = join(dirname(video), `${basename(video, extname(video))}-frame-${two(Math.floor(s / 60))}m${two(s % 60)}s`)
  const d = new Date(takenAt + atMs)
  const date = `${d.getFullYear()}:${two(d.getMonth() + 1)}:${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
  const jpeg = await sharp(png)
    .flatten()
    .withExif({ IFD0: { Orientation: '1', DateTime: date }, IFD2: { DateTimeOriginal: date } })
    .jpeg({ quality: 95 })
    .toBuffer()
  for (let n = 1; ; n++) {
    const path = `${stem}${n === 1 ? '' : `-${n}`}.jpg`
    if (await access(path).then(() => true, () => false)) continue
    try {
      await writeFile(path, jpeg, { flag: 'wx' })
      return path
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
}
