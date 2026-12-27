import type { FaceSpot, Point } from '@shared/edits'
import { STYLE_TARGET } from './models/styled'

const MAX = 8
const unit = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null

function spot(f: unknown): FaceSpot | null {
  const o = f as { box?: unknown; points?: unknown }
  if (
    !o ||
    !Array.isArray(o.box) ||
    o.box.length !== 4 ||
    !Array.isArray(o.points) ||
    o.points.length !== 5
  )
    return null
  const box = o.box.map(unit)
  const points = o.points.map((q) => (Array.isArray(q) && q.length === 2 ? q.map(unit) : [null]))
  if (box.some((v) => v === null) || points.some((q) => q.some((v) => v === null))) return null
  return { box: box as FaceSpot['box'], points: points as Point[] }
}

/**
 * The faces on a library photo (a media id) or a Clipboard picture (`clip-<hex>`), found by the engine on the same
 * picture AI styles use; biggest first, at most 8. None when it can't tell (no photo, no face models, an error) —
 * unless `strict`, when not being able to tell is an error (so "no faces" is never a guess).
 */
export async function findFaces(
  target: string,
  deps: {
    engine: { call(method: string, params: Record<string, unknown>): Promise<unknown> }
    source(target: string): Promise<string | null>
  },
  strict = false
): Promise<FaceSpot[]> {
  if (!STYLE_TARGET.test(target)) return []
  try {
    const photo = await deps.source(target)
    if (!photo) {
      if (strict) throw new Error('PICX_NO_PHOTO: The photo couldn’t be read.')
      return []
    }
    const r = (await deps.engine.call('faces', { photo })) as { faces?: unknown }
    if (!Array.isArray(r?.faces)) return []
    return r.faces
      .map(spot)
      .filter((f): f is FaceSpot => !!f)
      .slice(0, MAX)
  } catch (err) {
    if (strict) throw err
    return []
  }
}
