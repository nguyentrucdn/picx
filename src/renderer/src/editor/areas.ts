import type { Area } from '@shared/edits'

export const KIND_NAME = {
  gradient: 'Gradient',
  radial: 'Radial',
  brush: 'Brush',
  ai: 'Part'
} as const

export interface BrushState {
  mode: 'add' | 'remove' | null
  /** Radius, as a fraction of the photo's long side. */
  size: number
}

/** A new area of this kind, placed where it is most often wanted (a gradient over the sky, a circle in the middle). */
export function newArea(
  kind: Area['kind'],
  areas: Area[],
  ai?: { model: string; parts: string[]; name: string }
): Area {
  const n = areas.filter((a) => a.kind === kind).length + 1
  return {
    id: `a${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
    name: ai ? ai.name : `${KIND_NAME[kind]} ${n}`,
    ...(ai ? { ai: { model: ai.model, parts: ai.parts } } : {}),
    kind,
    hidden: false,
    invert: false,
    ...(kind === 'gradient' ? { gradient: { x1: 0.5, y1: 0, x2: 0.5, y2: 0.5 } } : {}),
    ...(kind === 'radial'
      ? { radial: { cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.25, angle: 0, feather: 0.5 } }
      : {}),
    strokes: { add: [], remove: [] },
    adjust: {}
  }
}
