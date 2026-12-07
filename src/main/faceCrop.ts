import type { Db } from './db/db'
import sharp from './imaging'
import { previewPath } from './paths'

const SIZE = 256
/** How much of the photo around the face to show. */
const ROOM = 1.6

/** A person's face cut out of their photo, as a JPEG; null if that photo is gone or was replaced. */
export async function faceCrop(db: Db, userData: string, faceId: number): Promise<Buffer | null> {
  const f = db
    .prepare('SELECT fa.x, fa.y, fa.w, fa.h, m.content_hash AS hash FROM faces fa JOIN media m ON m.id = fa.media_id AND m.content_hash = fa.content_hash WHERE fa.id = ?')
    .get(faceId) as { x: number; y: number; w: number; h: number; hash: string } | undefined
  if (!f) return null
  try {
    const file = previewPath(userData, f.hash)
    const { width: W = 0, height: H = 0 } = await sharp(file).metadata()
    const side = Math.max(1, Math.min(W, H, Math.round(Math.max(f.w * W, f.h * H) * ROOM)))
    const at = (center: number, max: number): number => Math.max(0, Math.min(max - side, Math.round(center - side / 2)))
    return await sharp(file)
      .extract({ left: at((f.x + f.w / 2) * W, W), top: at((f.y + f.h / 2) * H, H), width: side, height: side })
      .resize(SIZE, SIZE)
      .jpeg({ quality: 85 })
      .toBuffer()
  } catch {
    return null
  }
}
