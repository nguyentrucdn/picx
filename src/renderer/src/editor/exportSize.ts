/** How big an export is: its long edge, its width (the height follows the photo's shape), or null for the original. */
export type ExportSize = { longEdge: number } | { width: number } | null

/** The long edge that gives this size to a picture of outW × outH; null for the original. */
export function maxSideFor(size: ExportSize, outW: number, outH: number): number | null {
  if (!size) return null
  if ('longEdge' in size) return size.longEdge
  const w = Math.max(1, size.width)
  return Math.round((w / outW) * Math.max(outW, outH))
}
