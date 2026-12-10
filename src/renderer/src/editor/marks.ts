import {
  borderInset,
  outputSize,
  sourceToOutput,
  type EditParams,
  type Point,
  type Sticker,
  type Stroke
} from '@shared/edits'
import { accessory, artAspect, artUrl } from './accessories'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Canvas = HTMLCanvasElement | OffscreenCanvas

/** Draw the markup of an edited photo, w × h pixels big. `base` is the photo without it (for hiding parts). */
export function drawMarks(
  ctx: Ctx,
  base: Canvas,
  p: EditParams,
  srcW: number,
  srcH: number,
  w: number,
  h: number
): void {
  const out = outputSize(srcW, srcH, p)
  const unit = (Math.max(w / out.w, h / out.h) * Math.max(srcW, srcH)) | 0 // the photo's long side on this picture
  const at = photoAt(srcW, srcH, p, w, h)
  // what hides goes first, so arrows and text on it stay readable
  for (const m of [...p.marks].sort(
    (a, b) => Number(b.type === 'hide') - Number(a.type === 'hide')
  )) {
    const [x1, y1] = at(m.x1, m.y1)
    const [x2, y2] = at(m.x2, m.y2)
    const line = Math.max(2, unit * 0.005)
    ctx.save()
    ctx.lineWidth = line
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.strokeStyle = ctx.fillStyle = m.color
    if (m.type === 'hide') {
      const [l, t] = [Math.max(0, Math.min(x1, x2)), Math.max(0, Math.min(y1, y2))]
      const [bw, bh] = [Math.min(w, Math.max(x1, x2)) - l, Math.min(h, Math.max(y1, y2)) - t]
      if (bw >= 1 && bh >= 1) {
        // Few, big blocks, each the true average of what it covers (halving averages pixel pairs; one big step would skip
        // most of them), so nothing can be read back.
        const block = Math.max(6, unit * 0.03, Math.min(bw, bh) / 5)
        const [tw, th] = [Math.max(1, Math.round(bw / block)), Math.max(1, Math.round(bh / block))]
        let small = new OffscreenCanvas(Math.ceil(bw), Math.ceil(bh))
        small.getContext('2d')!.drawImage(base, l, t, bw, bh, 0, 0, small.width, small.height)
        while (small.width > tw || small.height > th) {
          const half = new OffscreenCanvas(
            Math.max(tw, Math.ceil(small.width / 2)),
            Math.max(th, Math.ceil(small.height / 2))
          )
          half.getContext('2d')!.drawImage(small, 0, 0, half.width, half.height)
          small = half
        }
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(small, l, t, bw, bh)
      }
    } else if (m.type === 'draw' && m.pts?.length) {
      ctx.lineWidth = Math.max(1, (m.size ?? 0.01) * unit)
      ctx.beginPath()
      m.pts.forEach(([x, y], i) => (i ? ctx.lineTo(...at(x, y)) : ctx.moveTo(...at(x, y))))
      if (m.pts.length === 1) ctx.lineTo(at(...m.pts[0])[0] + 0.01, at(...m.pts[0])[1])
      ctx.stroke()
    } else if (m.type === 'box')
      ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
    else if (m.type === 'arrow') {
      const a = Math.atan2(y2 - y1, x2 - x1)
      const head = line * 4
      const tip = (d: number): [number, number] => [
        x2 - head * Math.cos(a + d),
        y2 - head * Math.sin(a + d)
      ]
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2 - line * Math.cos(a), y2 - line * Math.sin(a))
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x2, y2)
      ctx.lineTo(...tip(0.5))
      ctx.lineTo(...tip(-0.5))
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    } else {
      const size = Math.max(10, unit * 0.035)
      ctx.font = `600 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`
      ctx.textBaseline = 'top'
      ctx.lineWidth = size / 6
      ctx.strokeStyle = /^#f/i.test(m.color) ? 'rgba(0,0,0,0.65)' : 'rgba(255,255,255,0.75)'
      ctx.strokeText(m.text, x1, y1)
      ctx.fillText(m.text, x1, y1)
    }
    ctx.restore()
  }
  for (const t of p.stickers) drawSticker(ctx, t, stickerFrame(srcW, srcH, t, at))
}

/** Where a point of the original photo (0–1) lands on the finished picture, w × h pixels with its border. */
export function photoAt(
  srcW: number,
  srcH: number,
  p: EditParams,
  w: number,
  h: number
): (x: number, y: number) => Point {
  const b = borderInset(srcW, srcH, p, w, h)
  return (x, y) => {
    const [ox, oy] = sourceToOutput(srcW, srcH, p, x, y)
    return [b + ox * (w - 2 * b), b + oy * (h - 2 * b)]
  }
}

/** The angle and flip that make a new sticker stand upright on the finished picture, however the photo is turned. */
export function upright(frame: DOMMatrix): { angle: number; flip: boolean } {
  const flip = frame.a * frame.d - frame.b * frame.c < 0
  const deg = (Math.atan2(flip ? -frame.b : frame.b, flip ? -frame.a : frame.a) * 180) / Math.PI
  return { angle: Math.round(flip ? deg : -deg), flip }
}

/** An emoji or a piece of art: height over width of its frame. */
export const stickerAspect = (t: Sticker): number => (t.kind === 'art' ? artAspect(t.id) : 1)

/**
 * The 2D transform from a sticker's own space (centred, x right, y down, in units of the photo's long side, already
 * turned by its angle and flipped) to the picture, given how photo points land on it. Follows the photo's turns,
 * flips, straightening and crop.
 */
export function stickerFrame(
  srcW: number,
  srcH: number,
  t: Sticker,
  at: (x: number, y: number) => Point
): DOMMatrix {
  const L = Math.max(srcW, srcH)
  const e = 0.01
  const c = at(t.x, t.y)
  const ux = at(t.x + (e * L) / srcW, t.y)
  const vy = at(t.x, t.y + (e * L) / srcH)
  return new DOMMatrix([
    (ux[0] - c[0]) / e,
    (ux[1] - c[1]) / e,
    (vy[0] - c[0]) / e,
    (vy[1] - c[1]) / e,
    c[0],
    c[1]
  ])
    .rotate(t.angle)
    .scale(t.flip ? -1 : 1, 1)
}

export const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
const art = new Map<string, HTMLImageElement>()

/** Load the pictures of the art stickers in these edits (emoji need nothing). True when any was new. */
export async function prepareStickers(p: EditParams): Promise<boolean> {
  const missing = [...new Set(p.stickers.filter((t) => t.kind === 'art').map((t) => t.id))].filter(
    (id) => !art.has(id) && accessory(id)
  )
  await Promise.all(
    missing.map(async (id) => {
      const img = new Image()
      img.src = artUrl(id)
      await img.decode().catch(() => undefined)
      art.set(id, img)
    })
  )
  return missing.length > 0
}

function drawSticker(ctx: Ctx, t: Sticker, frame: DOMMatrix): void {
  ctx.save()
  ctx.transform(frame.a, frame.b, frame.c, frame.d, frame.e, frame.f)
  if (t.kind === 'art') {
    const img = art.get(t.id)
    const h = t.size * stickerAspect(t)
    if (img?.complete && img.naturalWidth) ctx.drawImage(img, -t.size / 2, -h / 2, t.size, h)
  } else {
    // drawn big, then scaled to the sticker's width: fonts a fraction of a pixel tall draw nothing
    const F = 200
    ctx.font = `${F}px ${EMOJI_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const w = ctx.measureText(t.id).width || F
    ctx.scale(t.size / w, t.size / w)
    ctx.fillText(t.id, 0, 0)
  }
  ctx.restore()
}

/** The finished picture: the rendered photo, with its markup and stickers when there are any. */
export async function withMarks(
  base: OffscreenCanvas,
  p: EditParams,
  srcW: number,
  srcH: number
): Promise<OffscreenCanvas> {
  if (!p.marks.length && !p.stickers.length) return base
  await prepareStickers(p)
  const out = new OffscreenCanvas(base.width, base.height)
  const ctx = out.getContext('2d')!
  ctx.drawImage(base, 0, 0)
  drawMarks(ctx, base, p, srcW, srcH, out.width, out.height)
  return out
}

/** Where the lighten/darken brush went: red lightens, green darkens. Soft-edged, w × h of the whole photo. */
export function brushMask(strokes: Stroke[], srcW: number, srcH: number): OffscreenCanvas {
  const s = 768 / Math.max(srcW, srcH)
  const [w, h] = [Math.max(1, Math.round(srcW * s)), Math.max(1, Math.round(srcH * s))]
  const c = new OffscreenCanvas(w, h)
  const ctx = c.getContext('2d', { alpha: false })!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const k of strokes) {
    const r = k.r * Math.max(w, h)
    ctx.filter = `blur(${r * 0.45}px)`
    const v = Math.round(Math.min(1, Math.abs(k.amount)) * 128)
    ctx.strokeStyle = k.amount > 0 ? `rgb(${v} 0 0)` : `rgb(0 ${v} 0)`
    ctx.lineWidth = r * 1.5
    ctx.beginPath()
    k.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)))
    if (k.pts.length === 1) ctx.lineTo(k.pts[0][0] * w + 0.01, k.pts[0][1] * h)
    ctx.stroke()
  }
  return c
}

/** An area's brush: red where it was added to, green where it was taken away; soft-edged, w × h of the whole photo. */
export function areaMask(
  add: Stroke[],
  remove: Stroke[],
  srcW: number,
  srcH: number
): OffscreenCanvas {
  const s = 768 / Math.max(srcW, srcH)
  const [w, h] = [Math.max(1, Math.round(srcW * s)), Math.max(1, Math.round(srcH * s))]
  const c = new OffscreenCanvas(w, h)
  const ctx = c.getContext('2d', { alpha: false })!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const [list, colour] of [
    [add, 'rgb(255 0 0)'],
    [remove, 'rgb(0 255 0)']
  ] as const) {
    for (const k of list) {
      const r = k.r * Math.max(w, h)
      ctx.filter = `blur(${r * 0.3}px)`
      ctx.strokeStyle = colour
      ctx.lineWidth = r * 2
      ctx.beginPath()
      k.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)))
      if (k.pts.length === 1) ctx.lineTo(k.pts[0][0] * w + 0.01, k.pts[0][1] * h)
      ctx.stroke()
    }
  }
  return c
}
