/** First and last index to render for a scrolled list of fixed-size items (inclusive; [0, −1] when empty). */
export function virtualRange(offset: number, viewport: number, itemSize: number, count: number, overscan: number): [number, number] {
  if (count <= 0) return [0, -1]
  const first = Math.max(0, Math.floor(offset / itemSize) - overscan)
  const last = Math.min(count - 1, Math.ceil((offset + viewport) / itemSize) - 1 + overscan)
  return [Math.min(first, count - 1), last]
}
