import { outputSize, type EditParams } from '@shared/edits'
import { withMarks } from './marks'
import { EditRenderer } from './renderer'
import { loadStyled, styleTarget } from './styled'
import { loadColorized, loadErasures, loadMasks } from './aiResults'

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
 * (null = original); `gpuLimit` overrides the graphics limit (tests).
 */
export async function renderFullRes(
  id: number | string,
  params: EditParams,
  maxSide: number | null,
  gpuLimit?: number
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
    const wanted = maxSide ? Math.min(1, maxSide / Math.max(full.w, full.h)) : 1
    // never beyond the limit, nor beyond the (possibly reduced) source resolution
    const capped = Math.min(wanted, limit / Math.max(full.w, full.h), ss)
    const width = Math.max(1, Math.round(full.w * capped))
    const height = Math.max(1, Math.round(full.h * capped))
    r.setSource(bitmap, sw, sh)
    // An AI style: drawn from the picture the model made; without the model, the photo is drawn without it.
    const styled = await loadStyled(styleTarget(id), params.style)
    if (styled && 'image' in styled) r.setStyled(styled.image)
    // AI areas: drawn with their masks; without a model, only their brush strokes
    const masks = await loadMasks(styleTarget(id), params)
    for (const [area, img] of masks) r.setAreaMask(area, img)
    const erased = await loadErasures(styleTarget(id), params)
    for (const [e, patch] of erased) r.setErasure(e, patch)
    const colour = await loadColorized(styleTarget(id), params)
    if (colour && 'image' in colour) r.setColorized(colour.image)
    try {
      r.render(params, width, height)
      r.verifyOutput(width, height)
    } finally {
      bitmap.close()
      if (styled && 'image' in styled) styled.image.close()
      for (const img of masks.values()) img.close()
      for (const x of erased.values()) x.image.close()
      if (colour && 'image' in colour) colour.image.close()
    }
    const blob = await (
      await withMarks(canvas, params, sw, sh)
    ).convertToBlob({ type: 'image/png' })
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
