// Graphics self-test page: runs the edit pipeline on a tiny image and returns the pixels.
// Used by the end-to-end tests; not reachable from the app's UI.
import { normalizeEdits } from '@shared/edits'
import { renderFullRes } from './editor/exportImage'
import { EditRenderer } from './editor/renderer'

async function picxPipeline(rgba: number[], w: number, h: number, params: unknown, outW: number, outH: number): Promise<number[]> {
  const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray(rgba), w, h), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none'
  })
  const r = new EditRenderer(document.createElement('canvas')) // fresh canvas: dispose() releases its context
  r.setSource(bitmap, w, h)
  r.render(normalizeEdits(params), outW, outH)
  const out = Array.from(r.readPixels())
  r.dispose()
  return out
}

;(window as unknown as { picxPipeline: typeof picxPipeline }).picxPipeline = picxPipeline

/** Full-resolution export render with a forced graphics limit; returns size and whether it was downscaled. */
async function picxRenderFullRes(id: number, params: unknown, maxSide: number | null, gpuLimit?: number) {
  const r = await renderFullRes(id, normalizeEdits(params), maxSide, gpuLimit)
  return { width: r.width, height: r.height, downscaled: r.downscaled, limit: r.limit }
}
;(window as unknown as { picxRenderFullRes: typeof picxRenderFullRes }).picxRenderFullRes = picxRenderFullRes

/** Render after the context is lost, then verify — returns the error message ('' when it wrongly passes). */
async function picxRenderAfterLoss(): Promise<string> {
  const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray([255, 0, 0, 255]), 1, 1))
  const canvas = document.createElement('canvas')
  const r = new EditRenderer(canvas)
  r.setSource(bitmap, 1, 1)
  canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext()
  r.render(normalizeEdits({}), 4, 4)
  try {
    r.verifyOutput(4, 4)
    return ''
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
;(window as unknown as { picxRenderAfterLoss: typeof picxRenderAfterLoss }).picxRenderAfterLoss = picxRenderAfterLoss
