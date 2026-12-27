import type { EditParams } from './edits'
import type { ModelUse } from './models'

export type EnhanceFix = 'light' | 'shake' | 'faces' | 'haze' | 'colour'
type AiField = 'deblur' | 'restore' | 'haze' | 'colorize'

/** Each AI fix's value, and the model it needs. */
const FIX: Record<Exclude<EnhanceFix, 'light'>, { field: AiField; value: number }> = {
  shake: { field: 'deblur', value: 60 },
  faces: { field: 'restore', value: 70 },
  haze: { field: 'haze', value: -40 },
  colour: { field: 'colorize', value: 100 }
}
export const MODEL_FOR: Record<Exclude<EnhanceFix, 'light'>, ModelUse> = {
  shake: 'deblur',
  faces: 'restore',
  haze: 'depth',
  colour: 'colorize'
}

/** Below this mean saturation (HSV, 0–1) a photo counts as black and white. */
const MONO = 0.06

/** Whether RGBA pixels are (nearly) without colour. */
export function isMonochrome(rgba: Uint8ClampedArray): boolean {
  const n = Math.floor(rgba.length / 4)
  if (!n) return false
  let sum = 0
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4]
    const g = rgba[i * 4 + 1]
    const b = rgba[i * 4 + 2]
    const max = Math.max(r, g, b)
    if (max) sum += (max - Math.min(r, g, b)) / max
  }
  return sum / n < MONO
}

/** What Auto-enhance sets on one photo, given what it is; the fixes that don't fit it are skipped. */
export function enhancePlan(
  fixes: Set<EnhanceFix>,
  facts: { faces: boolean; mono: boolean }
): { set: Partial<Pick<EditParams, AiField>>; light: boolean; skipped: EnhanceFix[] } {
  const set: Partial<Pick<EditParams, AiField>> = {}
  const skipped: EnhanceFix[] = []
  for (const f of ['shake', 'faces', 'haze', 'colour'] as const) {
    if (!fixes.has(f)) continue
    if ((f === 'faces' && !facts.faces) || (f === 'colour' && !facts.mono)) skipped.push(f)
    else set[FIX[f].field] = FIX[f].value
  }
  return { set, light: fixes.has('light'), skipped }
}
