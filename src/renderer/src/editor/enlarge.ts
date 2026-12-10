/** The longest side an enlarged export may have (memory and image formats stay sensible). */
export const MAX_ENLARGED = 16384

/** How many times a w × h picture can be enlarged when `wanted` was asked for (4, 2, or 1 for not at all). */
export function enlargeScale(
  w: number,
  h: number,
  wanted: 1 | 2 | 4
): { scale: 1 | 2 | 4; capped: boolean } {
  const fits = (k: number): boolean => Math.max(w, h) * k <= MAX_ENLARGED
  const scale = wanted === 4 && fits(4) ? 4 : wanted >= 2 && fits(2) ? 2 : 1
  return { scale, capped: scale < wanted }
}
