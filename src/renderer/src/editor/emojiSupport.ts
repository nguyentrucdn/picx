import { EMOJI_FONT } from './marks'

const S = 24
let ctx: OffscreenCanvasRenderingContext2D | null = null
const known = new Map<string, boolean>()

/**
 * Whether the system's emoji font can draw this emoji. Drawn in pure green: plain fonts, and the boxes drawn for
 * characters no font has, take that colour; an emoji font draws its own colours. Remembered.
 */
export function drawable(e: string): boolean {
  let ok = known.get(e)
  if (ok !== undefined) return ok
  if (!ctx) {
    ctx = new OffscreenCanvas(S, S).getContext('2d', { willReadFrequently: true })!
    ctx.font = `${S - 4}px ${EMOJI_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#00ff00'
  }
  ctx.clearRect(0, 0, S, S)
  ctx.fillText(e, S / 2, S / 2)
  const d = ctx.getImageData(0, 0, S, S).data
  ok = false
  for (let i = 0; i < d.length && !ok; i += 4)
    ok = d[i + 3] > 128 && (d[i] > 60 || d[i + 2] > 60 || d[i + 1] < 150)
  known.set(e, ok)
  return ok
}
