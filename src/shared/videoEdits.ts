/**
 * A video being edited: whole videos laid end to end make one timeline (in ms), and `parts` are what is kept of it.
 * Everything here is arithmetic on that; nothing is stored, and the originals are only read.
 */
import { DEFAULT_EDITS, geometryMatrix, outputSize, RANGES, type Adjustment, type EditParams } from './edits'

export interface VideoClip {
  /** This use of the video: the same one can be there twice. */
  key: string
  id: number
  name: string
  ms: number
  /** As played. */
  width: number
  height: number
  /** Turning, cropping, straightening, light and colour. */
  edits: EditParams
}
export interface Part {
  start: number
  end: number
}
export interface VideoText {
  key: string
  text: string
  color: string
  /** Height of the letters, as a fraction of the picture's. */
  size: number
  /** Middle of the text on the finished picture, 0–1. */
  x: number
  y: number
  /** Timeline. */
  start: number
  end: number
}
export interface VideoProject {
  clips: VideoClip[]
  /** In order, not overlapping; two can touch (split there). */
  parts: Part[]
  speed: number
  /** 0–2; 1 as it was. */
  volume: number
  mute: boolean
  /** Picture and sound, ms of the finished video. */
  fadeIn: number
  fadeOut: number
  music: { token: string; name: string; volume: number } | null
  texts: VideoText[]
  /** At most this many pixels on the short side. */
  side: number | null
  maxMB: number | null
}

export const MIN_PART = 200
export const VIDEO_LOOK = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation'] as const satisfies Adjustment[]

export function newProject(clips: VideoClip[]): VideoProject {
  const p: VideoProject = { clips: [], parts: [], speed: 1, volume: 1, mute: false, fadeIn: 0, fadeOut: 0, music: null, texts: [], side: null, maxMB: null }
  return clips.reduce(addClip, p)
}

export const total = (p: VideoProject): number => p.clips.reduce((n, c) => n + c.ms, 0)
export const offsetOf = (p: VideoProject, clip: number): number => p.clips.slice(0, clip).reduce((n, c) => n + c.ms, 0)

/** Which video is at this time, and where in it. */
export function clipAt(p: VideoProject, t: number): { clip: number; ms: number } {
  let at = 0
  for (let i = 0; i < p.clips.length; i++) {
    if (t < at + p.clips[i].ms || i === p.clips.length - 1) return { clip: i, ms: Math.min(Math.max(0, t - at), p.clips[i].ms) }
    at += p.clips[i].ms
  }
  return { clip: 0, ms: 0 }
}

export const partAt = (p: VideoProject, t: number): number => p.parts.findIndex((x) => t >= x.start && t < x.end)

export function splitAt(p: VideoProject, t: number): VideoProject {
  const i = partAt(p, t)
  if (i < 0 || t - p.parts[i].start < MIN_PART || p.parts[i].end - t < MIN_PART) return p
  return { ...p, parts: p.parts.flatMap((x, k) => (k === i ? [{ start: x.start, end: t }, { start: t, end: x.end }] : [x])) }
}

/** Take a part out; the last one stays. */
export const removePart = (p: VideoProject, i: number): VideoProject => (p.parts.length > 1 && p.parts[i] ? { ...p, parts: p.parts.filter((_, k) => k !== i) } : p)

/** What isn't kept. */
export function gaps(p: VideoProject): Part[] {
  const out: Part[] = []
  let at = 0
  for (const x of p.parts) {
    if (x.start - at > 0.5) out.push({ start: at, end: x.start })
    at = x.end
  }
  if (total(p) - at > 0.5) out.push({ start: at, end: total(p) })
  return out
}

export const restoreGap = (p: VideoProject, g: Part): VideoProject => ({ ...p, parts: [...p.parts, g].sort((a, b) => a.start - b.start) })

/** Move one end of a part, up to its neighbours. */
export function moveEdge(p: VideoProject, i: number, which: 'start' | 'end', t: number): VideoProject {
  const x = p.parts[i]
  if (!x) return p
  const lo = i > 0 ? p.parts[i - 1].end : 0
  const hi = i < p.parts.length - 1 ? p.parts[i + 1].start : total(p)
  const v = which === 'start' ? Math.max(lo, Math.min(t, x.end - MIN_PART)) : Math.min(hi, Math.max(t, x.start + MIN_PART))
  return { ...p, parts: p.parts.map((y, k) => (k === i ? { ...y, [which]: v } : y)) }
}

/** Keep nothing before (or after) this time. */
export function trimTo(p: VideoProject, which: 'start' | 'end', t: number): VideoProject {
  const first = which === 'start'
  // beyond what is kept: reach out to there
  const kept = p.parts.filter((x) => (first ? x.end - t >= MIN_PART : t - x.start >= MIN_PART))
  if (!kept.length) return p
  const i = first ? 0 : kept.length - 1
  const at = Math.min(total(p), Math.max(0, t))
  return { ...p, parts: kept.map((x, k) => (k === i ? { ...x, [which]: at } : x)) }
}

export function addClip(p: VideoProject, c: VideoClip): VideoProject {
  const at = total(p)
  return { ...p, clips: [...p.clips, c], parts: [...p.parts, { start: at, end: at + c.ms }] }
}

/** The videos in another order, or fewer of them; what was cut from each, and the texts on it, go along. */
export function rearrange(p: VideoProject, order: number[]): VideoProject {
  const clips = order.map((i) => p.clips[i])
  const parts: Part[] = []
  const texts: VideoText[] = []
  let at = 0
  for (const i of order) {
    const from = offsetOf(p, i)
    const to = from + p.clips[i].ms
    for (const x of p.parts) {
      const start = Math.max(x.start, from)
      const end = Math.min(x.end, to)
      if (end - start > 0.5) parts.push({ start: start - from + at, end: end - from + at })
    }
    for (const t of p.texts) if (t.start >= from && t.start < to) texts.push({ ...t, start: t.start - from + at, end: t.end - from + at })
    at += p.clips[i].ms
  }
  if (!parts.length && clips.length) parts.push({ start: 0, end: at })
  return { ...p, clips, parts, texts: texts.map((t) => ({ ...t, end: Math.min(t.end, at) })) }
}

export interface Segment {
  clip: number
  start: number
  end: number
}

/** The pieces of the originals that make up the video, as few as possible. */
export function segments(p: VideoProject): Segment[] {
  const out: Segment[] = []
  for (const x of p.parts)
    p.clips.forEach((c, clip) => {
      const from = offsetOf(p, clip)
      const start = Math.max(x.start, from) - from
      const end = Math.min(x.end, from + c.ms) - from
      if (end - start <= 0.5) return
      const last = out.at(-1)
      if (last && last.clip === clip && Math.abs(last.end - start) < 0.5) last.end = end
      else out.push({ clip, start, end })
    })
  return out
}

/** Length of the finished video. */
export const finishedMs = (p: VideoProject): number => p.parts.reduce((n, x) => n + x.end - x.start, 0) / p.speed

/** Timeline → time in the finished video. What was cut out counts as the next thing kept. */
export function toFinished(p: VideoProject, t: number): number {
  return p.parts.reduce((n, x) => n + Math.max(0, Math.min(t, x.end) - x.start), 0) / p.speed
}

/** When, in the finished video, a stretch of the timeline shows. */
export function finishedRange(p: VideoProject, a: number, b: number): { from: number; to: number } | null {
  const from = toFinished(p, a)
  const to = toFinished(p, b)
  return to - from > 1 ? { from, to } : null
}

/** How bright and loud the finished video is at a time in it: 0–1. */
export function fadeAt(p: VideoProject, t: number): number {
  const end = finishedMs(p)
  const i = p.fadeIn > 0 ? t / p.fadeIn : 1
  const o = p.fadeOut > 0 ? (end - t) / p.fadeOut : 1
  return Math.min(1, Math.max(0, Math.min(i, o)))
}

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)
const SIDES = [2160, 1440, 1080, 720, 480, 360, 240]

/** Size of the finished picture: the first video's, unless a smaller one is asked for or needed. */
export function finishedSize(p: VideoProject): { width: number; height: number } {
  const c = p.clips[segments(p)[0]?.clip ?? 0]
  const o = outputSize(c.width, c.height, c.edits)
  const short = Math.min(o.w, o.h)
  let side = Math.min(short, p.side ?? short)
  if (p.maxMB) {
    // few bits: a smaller picture looks better than a smeared one
    const bits = (p.maxMB * 8e6) / Math.max(0.5, finishedMs(p) / 1000)
    const enough = (s: number): boolean => bits >= o.w * o.h * (s / short) ** 2 * 30 * 0.035
    if (!enough(side)) side = SIDES.find((s) => s < side && enough(s)) ?? Math.min(side, 240)
  }
  // encoders stop at 4096 for H.264
  const k = Math.min(side / short, 4096 / Math.max(o.w, o.h))
  return { width: even(o.w * k), height: even(o.h * k) }
}

const isDefault = (e: EditParams, but: (keyof EditParams)[] = []): boolean =>
  (Object.keys(DEFAULT_EDITS) as (keyof EditParams)[]).every((k) => k === 'preset' || but.includes(k) || JSON.stringify(e[k]) === JSON.stringify(DEFAULT_EDITS[k]))

export const hasLook = (e: EditParams): boolean => VIDEO_LOOK.some((k) => e[k] !== 0)

/** Whether only turning changes the picture, so that it can be copied as it is. */
export function keepsPicture(p: VideoProject): boolean {
  const s = segments(p)
  return s.length === 1 && isDefault(p.clips[s[0].clip].edits, ['rotate90']) && p.speed === 1 && !p.fadeIn && !p.fadeOut && !shownTexts(p).length && !p.maxMB && !smaller(p)
}
function smaller(p: VideoProject): boolean {
  const c = p.clips[segments(p)[0].clip]
  return p.side != null && p.side < Math.min(c.width, c.height)
}

export const shownTexts = (p: VideoProject): VideoText[] => p.texts.filter((t) => t.text.trim() && finishedRange(p, t.start, t.end))

/** Whether saving would make anything new. */
export function isChanged(p: VideoProject): boolean {
  const s = segments(p)
  if (s.length !== 1) return true
  const c = p.clips[s[0].clip]
  return s[0].start > 0.5 || c.ms - s[0].end > 0.5 || !isDefault(c.edits) || !keepsPicture(p) || p.mute || p.volume !== 1 || p.music != null
}

/** Only what video editing offers. */
export const videoLook = (look: Partial<EditParams>): Partial<EditParams> => Object.fromEntries(VIDEO_LOOK.map((k) => [k, Math.min(RANGES[k][1], Math.max(RANGES[k][0], look[k] ?? 0))]))

/** What the main process needs to make the video. */
export interface VideoJob {
  clips: { id: number; matrix: number[]; width: number; height: number; turns: number; lut: Uint8Array | null }[]
  segments: Segment[]
  speed: number
  volume: number
  fadeIn: number
  fadeOut: number
  music: { token: string; volume: number } | null
  overlays: { png: Uint8Array; from: number; to: number }[]
  width: number
  height: number
  maxBytes: number | null
  keepPicture: boolean
}

/** The job for this video; pictures of its texts and tables of its colours come from the window. */
export function jobOf(p: VideoProject, luts: (Uint8Array | null)[], overlays: VideoJob['overlays']): VideoJob {
  return {
    clips: p.clips.map((c, i) => {
      const [a, d, , b, e, , x, y] = geometryMatrix(c.width, c.height, c.edits) // column-major; no perspective, so the last row is 0 0 1
      const o = outputSize(c.width, c.height, c.edits)
      return { id: c.id, matrix: [a, b, x, d, e, y], width: o.w, height: o.h, turns: c.edits.rotate90, lut: luts[i] ?? null }
    }),
    segments: segments(p),
    speed: p.speed,
    volume: p.mute ? 0 : p.volume,
    fadeIn: p.fadeIn,
    fadeOut: p.fadeOut,
    music: p.music && { token: p.music.token, volume: p.music.volume },
    overlays,
    ...finishedSize(p),
    maxBytes: p.maxMB && p.maxMB * 1e6,
    keepPicture: keepsPicture(p)
  }
}
