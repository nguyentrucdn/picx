import type { StyleEdit } from '@shared/edits'
import { isBuiltinStyle } from '@shared/models'

/** What picx://styled/ calls a photo: its media id, or `clip-<id>` for a picture of the Clipboard page (its URL). */
export function styleTarget(id: number | string): string | null {
  if (typeof id === 'number') return String(id)
  const clip = /^picx:\/\/clip\/([0-9a-f]{16})/.exec(id)
  return clip ? `clip-${clip[1]}` : null
}

export const styledUrl = (target: string, style: StyleEdit): string =>
  `picx://styled/${target}/${style.id}${style.ref ? `?ref=${style.ref}` : ''}`

export type StyledLoad =
  { image: ImageBitmap } | { missing: 'model' | 'photo' | 'ref' } | { error: string }

/** The photo as its AI style made it; nothing for built-in effects. Made by the engine the first time, so it may take seconds. */
export async function loadStyled(
  target: string | null,
  style: StyleEdit | null
): Promise<StyledLoad | null> {
  if (!target || !style || isBuiltinStyle(style.id)) return null
  try {
    const res = await fetch(styledUrl(target, style))
    if (res.status === 404)
      return {
        missing: (res.headers.get('x-picx-missing') as 'model' | 'photo' | 'ref') ?? 'photo'
      }
    if (!res.ok) return { error: (await res.text()) || `Error ${res.status}` }
    return { image: await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none' }) }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}
