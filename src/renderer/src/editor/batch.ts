import { lookOf, normalizeEdits, withLook, type Look } from '@shared/edits'
import { useApp } from '../store'
import { autoLookOf } from './auto'
import { loadBitmap } from './Editor'
import { applyQuickEdit } from './quickEdit'

export type BatchEdit = { kind: 'auto' } | { kind: 'paste'; look: Look } | { kind: 'remove' }
export interface BatchResult {
  done: number
  failed: number
}

/** Edit photos one after another; `progress` returning false stops after the current one. */
export async function batchEdit(
  ids: number[],
  what: BatchEdit,
  progress: (done: number) => boolean
): Promise<BatchResult> {
  const r = { done: 0, failed: 0 }
  for (const [i, id] of ids.entries()) {
    if (!progress(i)) break
    try {
      const m = await window.picx.getMedia(id)
      if (!m) continue
      if (what.kind === 'remove') {
        await window.picx.revertEdits(id)
        useApp.setState({ lastEdit: { id, version: 0 } })
      } else {
        let look: Partial<Look>
        if (what.kind === 'paste') look = what.look
        else {
          const b = await loadBitmap(`picx://preview/${id}?edited=0&auto=${Date.now()}`, 400)
          look = autoLookOf(b)
          b.close()
        }
        await applyQuickEdit(m, (p) => withLook(p, look))
      }
      r.done++
    } catch {
      r.failed++
    }
  }
  return r
}

/** The photos among these (videos and unreadable files can't be edited), and how many already have edits. */
export async function editable(ids: number[]): Promise<{ ids: number[]; edited: number }> {
  const items = (await Promise.all(ids.map((id) => window.picx.getMedia(id)))).filter(
    (m) => m && m.kind === 'photo' && m.thumbState === 'ready'
  )
  return { ids: items.map((m) => m!.id), edited: items.filter((m) => m!.editVersion > 0).length }
}

const KEY = 'picx.copiedLook'
/** The edits last copied: kept on this computer, until others are copied. */
export const copiedLook = (): Look | null => {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? lookOf(normalizeEdits(JSON.parse(raw))) : null
  } catch {
    return null
  }
}
export const copyLook = (look: Look): void => localStorage.setItem(KEY, JSON.stringify(look))
