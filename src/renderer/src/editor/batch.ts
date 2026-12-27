import {
  DEFAULT_EDITS,
  flipVEdits,
  lookOf,
  mirrorEdits,
  normalizeEdits,
  turnEdits,
  withLook,
  type EditParams,
  type Look
} from '@shared/edits'
import type { BulkUndoEntry } from '@shared/types'
import { useApp } from '../store'
import { autoLookOf } from './auto'
import { loadBitmap } from './Editor'
import { applyQuickEdit } from './quickEdit'

export type Turn = 'left' | 'right' | 'flipH' | 'flipV'
export type BatchEdit =
  | { kind: 'auto' }
  | { kind: 'paste'; look: Look }
  | { kind: 'remove' }
  | { kind: 'preset'; name: string; look: Look }
  | { kind: 'turn'; turn: Turn }
  /** Any change: null leaves the photo as it is (counted as skipped). */
  | {
      kind: 'change'
      label: string
      change: (p: EditParams, id: number) => Promise<EditParams | null>
    }
export interface BatchResult {
  done: number
  failed: number
  skipped: number
}

const TURN_LABEL: Record<Turn, string> = {
  left: 'Rotate left',
  right: 'Rotate right',
  flipH: 'Flip horizontal',
  flipV: 'Flip vertical'
}
/** What the undo entry calls this change. */
export function batchLabel(what: BatchEdit): string {
  switch (what.kind) {
    case 'auto':
      return 'Auto-fix'
    case 'paste':
      return 'Paste edits'
    case 'remove':
      return 'Remove edits'
    case 'preset':
      return `Apply preset ${what.name}`
    case 'turn':
      return TURN_LABEL[what.turn]
    case 'change':
      return what.label
  }
}

/** The same edits turned or flipped as seen. */
export function turned(p: EditParams, turn: Turn): EditParams {
  if (turn === 'left') return turnEdits(p, -1)
  if (turn === 'right') return turnEdits(p, 1)
  return turn === 'flipH' ? mirrorEdits(p) : flipVEdits(p)
}

/** Tell every bulk menu that the change to undo is different now. */
export const UNDO_CHANGED = 'picx:bulk-undo-changed'
const undoChanged = (): void => void window.dispatchEvent(new Event(UNDO_CHANGED))

/** Edit photos one after another; `progress` returning false stops after the current one. The change is kept to undo. */
export async function batchEdit(
  ids: number[],
  what: BatchEdit,
  progress: (done: number) => boolean
): Promise<BatchResult> {
  const r = { done: 0, failed: 0, skipped: 0 }
  const undo: BulkUndoEntry[] = []
  for (const [i, id] of ids.entries()) {
    if (!progress(i)) break
    try {
      const m = await window.picx.getMedia(id)
      if (!m) continue
      const saved = await window.picx.getEdits(id)
      const before = saved ? normalizeEdits(saved.params) : null
      if (what.kind === 'remove') {
        await window.picx.revertEdits(id)
        useApp.setState({ lastEdit: { id, version: 0 } })
        undo.push({ mediaId: id, params: before, versionAfter: 0 })
        r.done++
        continue
      }
      const p = before ?? DEFAULT_EDITS
      let next: EditParams | null
      if (what.kind === 'paste') next = withLook(p, what.look)
      else if (what.kind === 'preset') next = withLook(p, what.look, what.name)
      else if (what.kind === 'turn') next = turned(p, what.turn)
      else if (what.kind === 'change') next = await what.change(p, id)
      else {
        const b = await loadBitmap(`picx://preview/${id}?edited=0&auto=${Date.now()}`, 400)
        next = withLook(p, autoLookOf(b))
        b.close()
      }
      if (!next) {
        r.skipped++
        continue
      }
      const after = next
      const version = await applyQuickEdit(m, () => after, true)
      undo.push({ mediaId: id, params: before, versionAfter: version })
      r.done++
    } catch {
      r.failed++
    }
  }
  if (undo.length) {
    await window.picx.recordBulkRun(batchLabel(what), undo)
    undoChanged()
  }
  return r
}

/** Put back the photos of the last bulk change, but not those edited since; then forget it. */
export async function undoLastBulk(
  progress: (done: number, total: number) => void = () => {}
): Promise<{ restored: number; skipped: number }> {
  const run = await window.picx.getBulkRun()
  const r = { restored: 0, skipped: 0 }
  if (!run) return r
  for (const [i, e] of run.entries.entries()) {
    progress(i, run.entries.length)
    try {
      const now = (await window.picx.getEdits(e.mediaId))?.version ?? 0
      if (now !== e.versionAfter) {
        r.skipped++
        continue
      }
      if (!e.params) {
        await window.picx.revertEdits(e.mediaId)
        useApp.setState({ lastEdit: { id: e.mediaId, version: 0 } })
      } else {
        const m = await window.picx.getMedia(e.mediaId)
        if (!m) continue
        const params = e.params
        await applyQuickEdit(m, () => params, true)
      }
      r.restored++
    } catch {
      r.skipped++
    }
  }
  await window.picx.clearBulkRun()
  undoChanged()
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
