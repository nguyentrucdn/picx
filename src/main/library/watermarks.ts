import { createHash } from 'crypto'
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import { DEFAULT_WATERMARK, type Watermark, type WatermarkPlace } from '@shared/types'
import type { Db } from '../db/db'
import sharp from '../imaging'

const KEY = 'watermarks'
const CHOICE = 'export_watermark'
const MAX = 50
const LOGO_SIDE = 4096
const PLACES: WatermarkPlace[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'centre']
const HASH = /^[0-9a-f]{64}$/

const num = (v: unknown, lo: number, hi: number, d: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d

function cleanOne(x: unknown): Watermark | null {
  const w = (x ?? {}) as Record<string, unknown>
  const name = typeof w.name === 'string' ? w.name.trim().slice(0, 40) : ''
  if (!name) return null
  const d = DEFAULT_WATERMARK
  return {
    name,
    kind: w.kind === 'logo' ? 'logo' : 'text',
    text: typeof w.text === 'string' ? w.text.slice(0, 200) : d.text,
    logo: typeof w.logo === 'string' && HASH.test(w.logo) ? w.logo : null,
    place: PLACES.includes(w.place as WatermarkPlace) ? (w.place as WatermarkPlace) : d.place,
    size: num(w.size, 2, 80, d.size),
    margin: num(w.margin, 0, 20, d.margin),
    opacity: num(w.opacity, 5, 100, d.opacity),
    colour: w.colour === 'black' ? 'black' : 'white'
  }
}

function clean(x: unknown): Watermark[] {
  if (!Array.isArray(x)) return []
  const out = new Map<string, Watermark>()
  for (const item of x) {
    const w = cleanOne(item)
    if (w) out.set(w.name.toLowerCase(), w)
  }
  return [...out.values()].slice(0, MAX)
}

const read = (db: Db, key: string): string | undefined =>
  (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
const write = (db: Db, key: string, value: string): void => {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

export function listWatermarks(db: Db): Watermark[] {
  try {
    return clean(JSON.parse(read(db, KEY) ?? '[]'))
  } catch {
    return []
  }
}

/** Keep these watermarks (cleaned), and delete logo files none of them uses. */
export async function saveWatermarks(db: Db, list: unknown, logoDir: string): Promise<Watermark[]> {
  const next = clean(list)
  write(db, KEY, JSON.stringify(next))
  const used = new Set(next.map((w) => w.logo).filter(Boolean))
  const files = await readdir(logoDir).catch(() => [] as string[])
  for (const f of files) {
    const m = /^([0-9a-f]{64})\.png$/.exec(f)
    if (m && !used.has(m[1])) await removeOwnLogo(logoDir, m[1])
  }
  return next
}

/** Delete one of our own logos: only ever <logoDir>/<sha256>.png. */
async function removeOwnLogo(logoDir: string, hash: string): Promise<void> {
  if (!HASH.test(hash)) return
  await unlink(join(logoDir, `${hash}.png`)).catch(() => undefined)
}

/** The watermark last chosen for export; null for none, or when it no longer exists. */
export function getExportWatermark(db: Db): string | null {
  const name = read(db, CHOICE)
  if (!name) return null
  return listWatermarks(db).find((w) => w.name.toLowerCase() === name.toLowerCase())?.name ?? null
}

export function setExportWatermark(db: Db, name: string | null): void {
  write(db, CHOICE, typeof name === 'string' ? name : '')
}

/** Copy a picture into logoDir as PNG (longest side at most 4096); returns its sha256. */
export async function importLogo(file: string, logoDir: string): Promise<string> {
  const png = await sharp(file)
    .rotate()
    .resize({ width: LOGO_SIDE, height: LOGO_SIDE, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer()
  const hash = createHash('sha256').update(png).digest('hex')
  await mkdir(logoDir, { recursive: true })
  const target = join(logoDir, `${hash}.png`)
  const tmp = `${target}.picx-tmp`
  await writeFile(tmp, png)
  await rename(tmp, target)
  return hash
}

/** The picx:// route for logos: picx://watermark/<sha256> → the PNG; null for every other URL. */
export function watermarkRoute(logoDir: string): (url: string) => Promise<Response | null> {
  return async (url) => {
    if (!url.startsWith('picx://watermark/')) return null
    const m = /^picx:\/\/watermark\/([0-9a-f]{64})(?:[?#]|$)/.exec(url)
    const notFound = (): Response => new Response('Not found', { status: 404 })
    if (!m) return notFound()
    try {
      const png = await readFile(join(logoDir, `${m[1]}.png`))
      return new Response(new Uint8Array(png), {
        headers: { 'content-type': 'image/png', 'cache-control': 'no-cache', 'access-control-allow-origin': '*' }
      })
    } catch {
      return notFound()
    }
  }
}
