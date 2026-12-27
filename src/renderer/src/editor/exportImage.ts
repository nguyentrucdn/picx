import { outputSize, type EditParams } from '@shared/edits'
import { withMarks } from './marks'
import { EditRenderer } from './renderer'
import { loadStyled, styleTarget } from './styled'
import { prepareAi } from './aiResults'
import { maxSideFor, type ExportSize } from './exportSize'

export interface FullResRender {
  bytes: Uint8Array
  width: number
  height: number
  /** True when the graphics limit (not the chosen size) made the result smaller than full resolution. */
  downscaled: boolean
  /** The largest image side this computer's graphics can process. */
  limit: number
}

const HARD_LIMIT = 16384

/**
 * Render `id`'s full-resolution source (or the picture at a picx:// URL) with `params` to PNG bytes. `maxSide` is the chosen size
 * (null = original; or an ExportSize); `gpuLimit` overrides the graphics limit (tests); `stamp` draws on the finished
 * picture before it is encoded (a watermark).
 */
export async function renderFullRes(
  id: number | string,
  params: EditParams,
  maxSide: number | ExportSize,
  gpuLimit?: number,
  stamp?: (ctx: OffscreenCanvasRenderingContext2D, width: number, height: number) => void
): Promise<FullResRender> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = `${typeof id === 'string' ? id : `picx://fullres/${id}`}${typeof id === 'string' && id.includes('?') ? '&' : '?'}t=${Date.now()}` // always the current file
  await img.decode()
  const canvas = new OffscreenCanvas(1, 1)
  const r = new EditRenderer(canvas)
  try {
    const limit = Math.min(gpuLimit ?? r.maxTextureSize, HARD_LIMIT)
    const nw = img.naturalWidth
    const nh = img.naturalHeight
    // The source texture itself must fit the limit.
    const ss = Math.min(1, limit / Math.max(nw, nh))
    const sw = Math.max(1, Math.round(nw * ss))
    const sh = Math.max(1, Math.round(nh * ss))
    const bitmap = await createImageBitmap(img, {
      resizeWidth: sw,
      resizeHeight: sh,
      resizeQuality: 'high',
      premultiplyAlpha: 'none'
    })
    // Output size at true full resolution, then capped by the chosen size and the graphics limit.
    const full = outputSize(nw, nh, params)
    const side = typeof maxSide === 'number' ? maxSide : maxSideFor(maxSide, full.w, full.h)
    const wanted = side ? Math.min(1, side / Math.max(full.w, full.h)) : 1
    // never beyond the limit, nor beyond the (possibly reduced) source resolution
    const capped = Math.min(wanted, limit / Math.max(full.w, full.h), ss)
    const width = Math.max(1, Math.round(full.w * capped))
    const height = Math.max(1, Math.round(full.h * capped))
    r.setSource(bitmap, sw, sh)
    // An AI style: drawn from the picture the model made; without the model, the photo is drawn without it.
    const styled = await loadStyled(styleTarget(id), params.style)
    if (styled && 'image' in styled) r.setStyled(styled.image)
    // AI areas: drawn with their masks (without a model, only their brush strokes); patches, depth and the rest
    const free = await prepareAi(r, styleTarget(id), params)
    try {
      r.render(params, width, height)
      r.verifyOutput(width, height)
    } finally {
      bitmap.close()
      if (styled && 'image' in styled) styled.image.close()
      free()
    }
    let marked = await withMarks(canvas, params, sw, sh)
    if (stamp) {
      // The rendered canvas is WebGL's (no 2-D context): stamp on a copy.
      const out = new OffscreenCanvas(marked.width, marked.height)
      const ctx = out.getContext('2d')!
      ctx.drawImage(marked, 0, 0)
      stamp(ctx, out.width, out.height)
      marked = out
    }
    const blob = await marked.convertToBlob({ type: 'image/png' })
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      width,
      height,
      downscaled: capped < wanted - 1e-9,
      limit
    }
  } finally {
    r.dispose()
  }
}
