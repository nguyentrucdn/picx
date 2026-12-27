import type { Watermark } from '@shared/types'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** The tallest a mark may be, as a share of the photo's height. */
const MAX_HEIGHT = 0.4
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

/** Where a mark of this shape (width ÷ height) goes on a photo of this size. */
export function watermarkBox(photoW: number, photoH: number, wm: Watermark, markAspect: number): Box {
  const aspect = markAspect > 0 && Number.isFinite(markAspect) ? markAspect : 1
  let w = (photoW * wm.size) / 100
  let h = w / aspect
  if (h > photoH * MAX_HEIGHT) {
    h = photoH * MAX_HEIGHT
    w = h * aspect
  }
  w = Math.min(photoW, Math.max(1, w))
  h = Math.min(photoH, Math.max(1, h))
  const m = (Math.min(photoW, photoH) * wm.margin) / 100
  const left = wm.place === 'top-left' || wm.place === 'bottom-left'
  const top = wm.place === 'top-left' || wm.place === 'top-right'
  let x = wm.place === 'centre' ? (photoW - w) / 2 : left ? m : photoW - w - m
  let y = wm.place === 'centre' ? (photoH - h) / 2 : top ? m : photoH - h - m
  x = Math.min(photoW - w, Math.max(0, x))
  y = Math.min(photoH - h, Math.max(0, y))
  return { x, y, w, h }
}

const font = (px: number): string => `bold ${px}px ${FONT}`

/** Stamp the mark on a photo drawn at 0,0 of this size. False when a logo mark has no logo (nothing is drawn). */
export function drawWatermark(ctx: Ctx, photoW: number, photoH: number, wm: Watermark, logo: ImageBitmap | null): boolean {
  if (wm.kind === 'logo' && !logo) return false
  if (wm.kind === 'text' && !wm.text.trim()) return true
  ctx.save()
  try {
    ctx.globalAlpha = wm.opacity / 100
    if (wm.kind === 'logo' && logo) {
      const b = watermarkBox(photoW, photoH, wm, logo.width / logo.height)
      ctx.drawImage(logo, b.x, b.y, b.w, b.h)
      return true
    }
    // The text's shape, measured at 100 px; drawn at the box's height.
    ctx.font = font(100)
    const m = ctx.measureText(wm.text)
    const b = watermarkBox(photoW, photoH, wm, m.width / 100)
    ctx.font = font(b.h)
    ctx.textBaseline = 'top'
    ctx.fillStyle = wm.colour === 'black' ? '#000' : '#fff'
    ctx.shadowColor = wm.colour === 'black' ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.5)'
    ctx.shadowBlur = b.h * 0.15
    ctx.fillText(wm.text, b.x, b.y, b.w)
    return true
  } finally {
    ctx.restore()
  }
}

/** The logo of a logo mark, or null (text marks, no logo, or it can't be read). */
export async function loadWatermarkLogo(wm: Watermark): Promise<ImageBitmap | null> {
  if (wm.kind !== 'logo' || !wm.logo) return null
  try {
    const res = await fetch(`picx://watermark/${wm.logo}`)
    if (!res.ok) return null
    return await createImageBitmap(await res.blob())
  } catch {
    return null
  }
}
