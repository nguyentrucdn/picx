/** Thumbnail size in the grids, in pixels; remembered on this computer. */
export const THUMB = { min: 80, max: 400, default: 180, step: 10 }
/** Above this, the 320-pixel thumbnail files look blurry, so the bigger previews are shown. */
export const SHARP_ABOVE = 280

const KEY = 'picx.thumbSize'
// The store reads this as it loads, also in unit tests, where there is no localStorage.
const storage = (): Storage | undefined => (typeof window === 'undefined' ? undefined : window.localStorage)

/** A saved size, kept within its limits; the default when there is none or it makes no sense. */
export function parseSize(raw: unknown, range: { min: number; max: number; default: number }): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN
  return Number.isFinite(n) ? Math.min(range.max, Math.max(range.min, Math.round(n))) : range.default
}

export const loadThumbSize = (): number => parseSize(storage()?.getItem(KEY), THUMB)
export const saveThumbSize = (n: number): void => storage()?.setItem(KEY, String(n))

type SizeRange = { min: number; max: number; step: number }
const clamp = (n: number, r: SizeRange): number => Math.min(r.max, Math.max(r.min, n))

/** One click on the small (-1) or big (1) icon: an eighth of the range, landing on the step. */
export function nudgeSize(n: number, r: SizeRange, dir: 1 | -1): number {
  const by = Math.max(r.step, Math.round((r.max - r.min) / 8 / r.step) * r.step)
  return clamp(Math.round((n + dir * by) / r.step) * r.step, r)
}

/**
 * ⌘/Ctrl + scroll, or a pinch (which arrives as a scroll with Ctrl): scrolling up / spreading the fingers is bigger.
 * Unrounded, so the many small steps of a trackpad add up; round it to show it.
 */
export function wheelSize(n: number, r: SizeRange, deltaY: number): number {
  return clamp(n * Math.exp(-deltaY * 0.002), r)
}
