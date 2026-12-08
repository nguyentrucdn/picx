import type { Look } from './edits'

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

/**
 * A gentle fix for a photo, from its pixels (RGBA, a small copy is enough): better exposure, the full range from black to
 * white, a colour cast taken out, duller colours lifted. Good photos come out almost unchanged.
 */
export function autoLook(px: ArrayLike<number>): Partial<Look> {
  const n = Math.floor(px.length / 4)
  if (!n) return {}
  const hist = new Array<number>(256).fill(0)
  let satSum = 0
  let grey = 0
  let rSum = 0
  let bSum = 0
  let gSum = 0
  for (let i = 0; i < n; i++) {
    const r = px[i * 4] / 255
    const g = px[i * 4 + 1] / 255
    const b = px[i * 4 + 2] / 255
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
    hist[Math.min(255, Math.round(l * 255))]++
    const max = Math.max(r, g, b)
    const sat = max - Math.min(r, g, b)
    satSum += sat
    // nearly grey things of middling brightness tell the light's colour; coloured ones (grass, sky) don't
    if (sat < 0.2 && l > 0.2 && l < 0.85) {
      grey++
      rSum += linear(r)
      gSum += linear(g)
      bSum += linear(b)
    }
  }
  const at = (f: number): number => {
    let seen = 0
    for (let i = 0; i < 256; i++) if ((seen += hist[i]) >= f * n) return i / 255
    return 1
  }
  const dark = at(0.005)
  const mid = at(0.5)
  const bright = at(0.995)
  if (bright - dark < 0.02) return {} // one flat colour: nothing to go by

  // Half of the way to a middling brightness; night and snow scenes stay night and snow.
  const ev = clamp(Math.log2(linear(0.46) / Math.max(linear(mid), 0.002)) * 0.4, -0.6, 0.8)
  const exposure = Math.abs(ev) < 0.12 ? 0 : Math.round(ev * 20) / 20
  const out: Partial<Look> = {
    exposure,
    // brightening already lifts the light end: leave room so it doesn't burn out
    whites: Math.round(clamp((0.97 - bright) / 0.2, 0, 0.6) * (exposure > 0 ? 40 : 80)),
    blacks: -Math.round(clamp((dark - 0.03) / 0.15, 0, 0.8) * 70),
    highlights: bright > 0.985 && at(0.9) > 0.85 ? -25 : 0,
    shadows: at(0.25) < 0.14 ? 20 : 0,
    vibrance: Math.round(clamp((0.3 - satSum / n) / 0.3, 0, 1) * (satSum / n < 0.02 ? 0 : 20)) // black-and-white stays so
  }
  if (grey > n * 0.1) {
    // the shader's white balance: red × (1 + 0.25 t), blue × (1 − 0.25 t). Half of the cast only: some of it is mood.
    const cast = (bSum - rSum) / (0.25 * (bSum + rSum))
    const t = Math.round(clamp(cast * 0.5, -0.25, 0.25) * 100)
    if (Math.abs(t) >= 4) out.temperature = t
    const tint = Math.round(clamp(((2 * gSum) / (rSum + bSum) - 1) / 0.15 * 0.5, -0.2, 0.2) * 100)
    if (Math.abs(tint) >= 4) out.tint = tint
  }
  for (const k of Object.keys(out) as (keyof Look)[]) if (!out[k]) delete out[k]
  return out
}
