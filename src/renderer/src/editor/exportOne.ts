import type { EditParams } from '@shared/edits'
import type { ExportFormat, MediaItem, Watermark } from '@shared/types'
import { enlargeScale } from './enlarge'
import { renderFullRes } from './exportImage'
import type { ExportSize } from './exportSize'
import { drawWatermark } from './watermark'

export type { ExportSize } from './exportSize'

export interface ExportOptions {
  format: ExportFormat
  quality: number
  size: ExportSize
  /** 1 for none; only when the enlarge model is ready. */
  enlarge: 1 | 2 | 4
  /** null: next to the original. */
  dir: string | null
  watermark: Watermark | null
}

/** Something to tell the user about one export. */
export type ExportNote = 'graphics-limit' | 'enlarge-capped' | 'too-big-to-enlarge' | 'no-watermark'

/** What each note says, for one photo. */
export const NOTE_TEXT: Record<ExportNote, string> = {
  'graphics-limit': 'Exported smaller: the largest size this computer’s graphics can process.',
  'enlarge-capped': 'Enlarged as much as fits.',
  'too-big-to-enlarge': 'This photo is too big to enlarge.',
  'no-watermark': 'Exported without its watermark (logo missing).'
}

/**
 * Export one photo with these edits: render it full size, stamp the watermark, enlarge, write a new file. The mark goes on
 * before enlarging, so an enlarged copy enlarges it with the photo. `logo` is the watermark's logo, loaded once per
 * batch (null for a text mark, or when it couldn't be read).
 */
export async function exportOne(
  item: MediaItem,
  params: EditParams,
  opts: ExportOptions,
  logo: ImageBitmap | null
): Promise<{ path: string; notes: ExportNote[] }> {
  const notes: ExportNote[] = []
  const wm = opts.watermark
  const r = await renderFullRes(
    item.id,
    params,
    opts.size,
    undefined,
    wm
      ? (ctx, w, h) => {
          if (!drawWatermark(ctx, w, h, wm, logo)) notes.push('no-watermark')
        }
      : undefined
  )
  if (r.downscaled) notes.push('graphics-limit')
  let bytes = r.bytes
  if (opts.enlarge > 1) {
    const k = enlargeScale(r.width, r.height, opts.enlarge)
    if (k.scale > 1) bytes = await window.picx.enlargeImage(r.bytes, k.scale as 2 | 4)
    if (k.capped) notes.push(k.scale > 1 ? 'enlarge-capped' : 'too-big-to-enlarge')
  }
  const out = await window.picx.exportImage(item.id, bytes, {
    format: opts.format,
    quality: opts.quality,
    dir: opts.dir
  })
  return { path: out.path, notes }
}

const photos = (n: number): string => `${n} ${n === 1 ? 'photo was' : 'photos were'}`
/** What the notes of many exports say: one sentence per kind, with how many photos it was. */
export function manyNotesText(counts: Partial<Record<ExportNote, number>>): string[] {
  const say: Record<ExportNote, (n: number) => string> = {
    'graphics-limit': (n) =>
      `${photos(n)} exported smaller: the largest size this computer’s graphics can process.`,
    'enlarge-capped': (n) => `${photos(n)} enlarged as much as fits.`,
    'too-big-to-enlarge': (n) => `${photos(n)} too big to enlarge.`,
    'no-watermark': (n) =>
      `${photos(n)} exported without ${n === 1 ? 'its' : 'their'} watermark (logo missing).`
  }
  return (Object.keys(say) as ExportNote[]).filter((k) => counts[k]).map((k) => say[k](counts[k]!))
}
