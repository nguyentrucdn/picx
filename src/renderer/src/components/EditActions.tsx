import { useRef, useState, type MutableRefObject } from 'react'
import type { MediaDetail, MediaItem } from '@shared/types'
import { lookOf } from '@shared/edits'
import { batchEdit, copiedLook, copyLook, editable, type BatchEdit } from '../editor/batch'
import { ExportDialog } from '../editor/ExportDialog'
import { errorText } from '../store'
import { Confirm } from './Confirm'
import { MoreMenu, type MenuEntry } from './MoreMenu'

const s = (n: number): string => (n === 1 ? 'photo' : 'photos')

/** A ⋯ menu that edits photos without opening the editor: Auto, copy, paste and remove edits; plus the caller's own entries. */
export function EditActions(props: {
  ids: number[]
  extra?: MenuEntry[]
  note(text: string): void
  /** Set to the same entries, for any photos: for a right-click menu. */
  entries?: MutableRefObject<((ids: number[]) => MenuEntry[]) | null>
}): React.JSX.Element {
  const [ask, setAsk] = useState<{ what: BatchEdit; ids: number[]; edited: number } | null>(null)
  const [running, setRunning] = useState<{ done: number; total: number } | null>(null)
  const stop = useRef(false)
  const [exporting, setExporting] = useState<{ items: MediaItem[]; leftOut: string | null } | null>(
    null
  )

  const startExport = async (chosen: number[]): Promise<void> => {
    const { ids } = await editable(chosen)
    if (!ids.length) return props.note('Only photos can be exported this way.')
    const all = await Promise.all(chosen.map((id) => window.picx.getMedia(id)))
    const items: MediaItem[] = all.filter((m): m is MediaDetail => !!m && ids.includes(m.id))
    const videos = all.filter((m) => m?.kind === 'video').length
    const others = chosen.length - items.length - videos
    const leftOut = [
      videos ? `${videos} ${videos === 1 ? 'video is' : 'videos are'} left out` : null,
      others
        ? `${others} ${others === 1 ? 'photo isn’t' : 'photos aren’t'} ready yet and ${others === 1 ? 'is' : 'are'} left out`
        : null
    ]
      .filter(Boolean)
      .join('; ')
    setExporting({ items, leftOut: leftOut ? `${leftOut}.` : null })
  }

  const run = async (ids: number[], what: BatchEdit): Promise<void> => {
    setAsk(null)
    stop.current = false
    const r = await batchEdit(ids, what, (done) => {
      if (ids.length > 1) setRunning({ done, total: ids.length })
      return !stop.current
    })
    setRunning(null)
    props.note(
      r.failed
        ? `${r.failed} ${s(r.failed)} couldn’t be changed.`
        : `${r.done} ${s(r.done)} changed.`
    )
  }
  const start = async (chosen: number[], what: BatchEdit): Promise<void> => {
    const { ids, edited } = await editable(chosen)
    if (!ids.length) return props.note('Only photos can be edited this way.')
    if (what.kind === 'remove' && !edited) return props.note('There are no edits to remove.')
    // Edits made before would be replaced: ask first.
    if (edited) setAsk({ what, ids, edited })
    else await run(ids, what)
  }
  const copy = async (id: number): Promise<void> => {
    try {
      const e = await window.picx.getEdits(id)
      if (!e) return props.note('This photo has no edits to copy.')
      copyLook(lookOf(e.params))
      props.note('Edits copied')
    } catch (err) {
      props.note(errorText(err))
    }
  }

  const entries = (ids: number[]): MenuEntry[] => [
    { label: 'Auto-fix', onClick: () => void start(ids, { kind: 'auto' }) },
    { label: 'Copy edits', disabled: ids.length !== 1, onClick: () => void copy(ids[0]) },
    {
      label: 'Paste edits',
      disabled: !copiedLook(),
      onClick: () => {
        const look = copiedLook()
        if (look) void start(ids, { kind: 'paste', look })
      }
    },
    { label: 'Remove edits', onClick: () => void start(ids, { kind: 'remove' }) },
    { label: 'Export…', onClick: () => void startExport(ids) }
  ]
  if (props.entries) props.entries.current = entries

  return (
    <>
      <MoreMenu items={() => [...entries(props.ids), ...(props.extra ?? [])]} />
      {ask && (
        <Confirm
          title={
            ask.what.kind === 'remove'
              ? `Remove the edits from ${ask.edited} ${s(ask.edited)}?`
              : `Change ${ask.ids.length} ${s(ask.ids.length)}?`
          }
          confirmLabel={ask.what.kind === 'remove' ? 'Remove edits' : 'Change'}
          danger={ask.what.kind === 'remove'}
          onCancel={() => setAsk(null)}
          onConfirm={() => void run(ask.ids, ask.what)}
        >
          <p>
            {ask.what.kind === 'remove'
              ? 'They go back to how they were taken.'
              : `${ask.edited} of them already ${ask.edited === 1 ? 'has' : 'have'} edits: the light and colour will be replaced. Cropping and rotation stay.`}
          </p>
        </Confirm>
      )}
      {exporting && (
        <ExportDialog
          items={exporting.items}
          leftOut={exporting.leftOut}
          onClose={() => setExporting(null)}
        />
      )}
      {running && (
        <Confirm
          title="Changing photos…"
          confirmLabel="Stop"
          onConfirm={() => (stop.current = true)}
          onCancel={() => (stop.current = true)}
        >
          <p data-testid="batch-progress">
            {running.done + 1} of {running.total}
          </p>
          <progress max={running.total} value={running.done} />
        </Confirm>
      )}
    </>
  )
}
