import { DEFAULT_EDITS, normalizeEdits, type EditParams } from '@shared/edits'
import type { MediaItem } from '@shared/types'
import { useApp } from '../store'
import { loadBitmap, renderToJpeg } from './Editor'

const SAVE_PREVIEW_MAX = 2048

/**
 * Change a photo's saved edits outside the editor (viewer rotate/flip): read the saved edits, apply `change`, render the
 * edited preview from the unedited one and save both. Returns the new edit version (0 when the result is no edit).
 */
export async function applyQuickEdit(
  item: MediaItem,
  change: (p: EditParams) => EditParams,
  /** Fail rather than save without an AI result the edits need (bulk changes). */
  strict = false
): Promise<number> {
  const saved = await window.picx.getEdits(item.id)
  const next = change(saved ? normalizeEdits(saved.params) : DEFAULT_EDITS)
  const source = await loadBitmap(
    `picx://preview/${item.id}?edited=0&open=${Date.now()}`,
    SAVE_PREVIEW_MAX
  )
  let jpeg: Uint8Array
  try {
    jpeg = await renderToJpeg(source, next, SAVE_PREVIEW_MAX, String(item.id), 0.9, strict)
  } finally {
    source.close()
  }
  const version = await window.picx.saveEdits(item.id, next, jpeg)
  useApp.setState({ lastEdit: { id: item.id, version } })
  return version
}
