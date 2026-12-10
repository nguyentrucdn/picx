import { autoLook } from '@shared/autoEdit'
import type { Look } from '@shared/edits'

/** Auto's suggestion for a photo. */
export function autoLookOf(source: ImageBitmap): Partial<Look> {
  const s = Math.min(1, 200 / Math.max(source.width, source.height))
  const c = new OffscreenCanvas(
    Math.max(1, Math.round(source.width * s)),
    Math.max(1, Math.round(source.height * s))
  )
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(source, 0, 0, c.width, c.height)
  return autoLook(ctx.getImageData(0, 0, c.width, c.height).data)
}
