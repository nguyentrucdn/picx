import type { Area, EditParams, Erasure } from '@shared/edits'

/** What an AI tool made for a photo, or why there is nothing. */
export type AiLoad<T = ImageBitmap> = { image: T } | { missing: string } | { error: string }

async function load(url: string): Promise<AiLoad<ImageBitmap> & { res?: Response }> {
  try {
    const res = await fetch(url)
    if (res.status === 404) return { missing: res.headers.get('x-picx-missing') ?? 'photo' }
    if (!res.ok) return { error: (await res.text()) || `Error ${res.status}` }
    return { image: await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none' }), res }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/** The URL of an AI area's mask on this photo. */
export const maskUrl = (target: string, a: Area): string | null =>
  a.ai ? `picx://mask/${target}/${a.ai.model}/${[...a.ai.parts].sort().join('+')}` : null

/** What decides an AI area's mask: when it changes, the mask is loaded again. */
export const maskKey = (a: Area): string =>
  a.ai ? `${a.ai.model}|${[...a.ai.parts].sort().join('+')}` : ''

/** An AI area's mask; made by the engine the first time, so it may take seconds. */
export async function loadMask(target: string, a: Area): Promise<AiLoad> {
  const url = maskUrl(target, a)
  if (!url) return { missing: 'part' }
  const r = await load(url)
  delete r.res
  return r
}

/** The masks of all visible AI areas of these edits (for export and saved previews), by area id. */
export async function loadMasks(
  target: string | null,
  p: EditParams
): Promise<Map<string, ImageBitmap>> {
  const out = new Map<string, ImageBitmap>()
  if (!target) return out
  await Promise.all(
    p.areas
      .filter((a) => a.kind === 'ai' && !a.hidden)
      .map(async (a) => {
        const r = await loadMask(target, a)
        if ('image' in r) out.set(a.id, r.image)
      })
  )
  return out
}

export interface Patch {
  image: ImageBitmap
  /** Where it goes on the photo, 0–1. */
  box: { x: number; y: number; w: number; h: number }
}

/** An erasure's patch: made by the engine from its strokes the first time (seconds), then from the cache. */
export async function loadErasure(
  target: string,
  e: Erasure
): Promise<Patch | { missing: string } | { error: string }> {
  try {
    const made = await window.picx.makeErasure(target, e.strokes)
    if ('missing' in made) return { missing: made.missing }
    const r = await load(`picx://erase/${target}/${made.hash}`)
    if (!('image' in r)) return r
    return { image: r.image, box: made.box }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/** The patches of all erasures of these edits (for export and saved previews), by erasure id. */
export async function loadErasures(
  target: string | null,
  p: EditParams
): Promise<Map<string, Patch>> {
  const out = new Map<string, Patch>()
  if (!target) return out
  await Promise.all(
    p.erasures.map(async (e) => {
      const r = await loadErasure(target, e)
      if ('image' in r) out.set(e.id, r)
    })
  )
  return out
}

/** The photo coloured by the colourise model; made by the engine the first time (seconds). */
export async function loadColorized(target: string | null, p: EditParams): Promise<AiLoad | null> {
  if (!target || p.colorize <= 0) return null
  const r = await load(`picx://colorized/${target}`)
  delete r.res
  return r
}
