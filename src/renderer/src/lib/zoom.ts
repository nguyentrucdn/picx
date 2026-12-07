/** Viewer zoom: `scale` is relative to "fit to window" (1 = fit). */
export const MAX_ZOOM = 8
export const ZOOM_STEP = 1.25

/** Scale at which one image pixel is one screen pixel. */
export function actualScale(originalLong: number, fittedLong: number): number {
  return fittedLong > 0 ? originalLong / fittedLong : 1
}

/** Zoom shown to the user: percent of the original's pixels. */
export function zoomPercent(scale: number, fittedLong: number, originalLong: number): number {
  return originalLong > 0 ? Math.round((scale * fittedLong * 100) / originalLong) : 100
}

/** Never smaller than fit; never bigger than 8× fit or 100 %, whichever is larger. */
export function clampZoom(next: number, actual: number): number {
  return Math.min(Math.max(MAX_ZOOM, actual), Math.max(1, next))
}
