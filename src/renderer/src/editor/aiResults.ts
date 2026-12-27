import { pointsSpec, type Area, type EditParams, type Erasure } from '@shared/edits'
import type { EditRenderer } from './renderer'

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

/** The URL of an AI area's mask on this photo (Tap to select: the candidate it picked, or the model's best guess). */
export const maskUrl = (target: string, a: Area): string | null =>
  !a.ai
    ? null
    : a.ai.points?.length
      ? `picx://select/${target}/${a.ai.model}/${pointsSpec(a.ai.points)}/${a.ai.pick ?? 'auto'}`
      : `picx://mask/${target}/${a.ai.model}/${[...a.ai.parts].sort().join('+')}`

/** What decides an AI area's mask: when it changes, the mask is loaded again. */
export const maskKey = (a: Area): string =>
  !a.ai
    ? ''
    : a.ai.points?.length
      ? `${a.ai.model}|${pointsSpec(a.ai.points)}|${a.ai.pick ?? 'auto'}`
      : `${a.ai.model}|${[...a.ai.parts].sort().join('+')}`

/**
 * An AI area's mask; made by the engine the first time, so it may take seconds. For Tap to select, also which of the
 * three candidates it is (0 smallest).
 */
export async function loadMask(target: string, a: Area): Promise<AiLoad & { pick?: number }> {
  const url = maskUrl(target, a)
  if (!url) return { missing: 'part' }
  const r = await load(url)
  const pick = r.res?.headers.get('x-picx-pick')
  delete r.res
  return pick != null ? { ...r, pick: Number(pick) } : r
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

/** How near each place in the photo is (white near), from the depth model; made the first time (a second or so). */
export async function loadDepth(target: string | null): Promise<AiLoad | null> {
  if (!target) return null
  const r = await load(`picx://depth/${target}`)
  delete r.res
  return r
}

/** The photo with camera shake fixed; made by the engine the first time (a minute or so). */
export async function loadDeblurred(target: string | null): Promise<AiLoad | null> {
  if (!target) return null
  const r = await load(`picx://deblurred/${target}`)
  delete r.res
  return r
}

/** The photo's faces restored (transparent elsewhere); made by the engine the first time (seconds). */
export async function loadRestored(target: string | null): Promise<AiLoad | null> {
  if (!target) return null
  const r = await load(`picx://restored/${target}`)
  delete r.res
  return r
}

/** Edits that need the depth model's picture. */
export const needsDepth = (p: EditParams): boolean =>
  p.haze !== 0 || p.lensBlur.amount > 0 || p.areas.some((a) => a.kind === 'depth' && !a.hidden)

/** Library photos shown in areas (Replace › Photo). */
export const replacePhotosOf = (p: EditParams): number[] => [
  ...new Set(
    p.areas.flatMap((a) =>
      !a.hidden && a.replace && 'photo' in a.replace ? [a.replace.photo] : []
    )
  )
]

/** Long side of a photo shown in an area. */
export const REPLACE_SIDE = 2048

/** A library photo to show in an area, at most REPLACE_SIDE. */
export async function loadReplacePhoto(media: number): Promise<AiLoad> {
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = `picx://preview/${media}`
    await img.decode()
    const s = Math.min(1, REPLACE_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    return {
      image: await createImageBitmap(img, {
        resizeWidth: Math.max(1, Math.round(img.naturalWidth * s)),
        resizeHeight: Math.max(1, Math.round(img.naturalHeight * s)),
        resizeQuality: 'high',
        premultiplyAlpha: 'none'
      })
    }
  } catch {
    return { missing: 'photo' }
  }
}

/**
 * Everything AI tools made that these edits use (masks, erase patches, colourised and shake-fixed photos, depth,
 * photos shown in areas), given to the renderer, for exports and saved previews. Returns what frees them.
 */
export async function prepareAi(
  r: EditRenderer,
  target: string | null,
  p: EditParams,
  /** Throw when an AI result these edits need can't be made (for bulk changes, which must not save without it). */
  strict = false
): Promise<() => void> {
  const [masks, erased, colour, depth, sharp, photos, faces] = await Promise.all([
    loadMasks(target, p),
    loadErasures(target, p),
    loadColorized(target, p),
    needsDepth(p) ? loadDepth(target) : null,
    p.deblur > 0 ? loadDeblurred(target) : null,
    Promise.all(replacePhotosOf(p).map(async (m) => [m, await loadReplacePhoto(m)] as const)),
    p.restore > 0 ? loadRestored(target) : null
  ])
  if (strict) {
    const failed = ([colour, depth, sharp, faces] as (AiLoad | { missing: string } | null)[]).find(
      (x) => x && !('image' in x)
    )
    const why = failed && ('error' in failed ? failed.error : 'missing' in failed ? `Needs ${failed.missing}` : '')
    if (why || erased.size < p.erasures.length) {
      for (const img of masks.values()) img.close()
      for (const x of erased.values()) x.image.close()
      for (const x of [colour, depth, sharp, faces]) if (x && 'image' in x) x.image.close()
      for (const [, img] of photos) if ('image' in img) img.image.close()
      throw new Error(`PICX_AI_FAILED: ${why || 'An erased area couldn’t be filled.'}`)
    }
  }
  for (const [area, img] of masks) r.setAreaMask(area, img)
  for (const [e, patch] of erased) r.setErasure(e, patch)
  if (colour && 'image' in colour) r.setColorized(colour.image)
  if (depth && 'image' in depth) r.setDepth(depth.image)
  if (sharp && 'image' in sharp) r.setDeblurred(sharp.image)
  if (faces && 'image' in faces) r.setRestored(faces.image)
  for (const [m, img] of photos) if ('image' in img) r.setReplacePhoto(m, img.image)
  return () => {
    for (const img of masks.values()) img.close()
    for (const x of erased.values()) x.image.close()
    for (const x of [colour, depth, sharp, faces]) if (x && 'image' in x) x.image.close()
    for (const [, img] of photos) if ('image' in img) img.image.close()
  }
}

/** The photo coloured by the colourise model; made by the engine the first time (seconds). */
export async function loadColorized(target: string | null, p: EditParams): Promise<AiLoad | null> {
  if (!target || p.colorize <= 0) return null
  const r = await load(`picx://colorized/${target}`)
  delete r.res
  return r
}
