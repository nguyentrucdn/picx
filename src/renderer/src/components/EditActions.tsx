import { useRef, useState } from 'react'
import { lookOf } from '@shared/edits'
import { batchEdit, copiedLook, copyLook, editable, type BatchEdit } from '../editor/batch'
import { errorText } from '../store'
import { Confirm } from './Confirm'
import { MoreMenu, type MenuEntry } from './MoreMenu'

const s = (n: number): string => (n === 1 ? 'photo' : 'photos')

/** A ⋯ menu that edits photos without opening the editor: Auto, copy, paste and remove edits; plus the caller's own entries. */
export function EditActions(props: { ids: number[]; extra?: MenuEntry[]; note(text: string): void }): React.JSX.Element {
  const [ask, setAsk] = useState<{ what: BatchEdit; ids: number[]; edited: number } | null>(null)
  const [running, setRunning] = useState<{ done: number; total: number } | null>(null)
  const stop = useRef(false)

  const run = async (ids: number[], what: BatchEdit): Promise<void> => {
    setAsk(null)
    stop.current = false
    const r = await batchEdit(ids, what, (done) => {
      if (ids.length > 1) setRunning({ done, total: ids.length })
      return !stop.current
    })
    setRunning(null)
    props.note(r.failed ? `${r.failed} ${s(r.failed)} couldn’t be changed.` : `${r.done} ${s(r.done)} changed.`)
  }
  const start = async (what: BatchEdit): Promise<void> => {
    const { ids, edited } = await editable(props.ids)
    if (!ids.length) return props.note('Only photos can be edited this way.')
    if (what.kind === 'remove' && !edited) return props.note('There are no edits to remove.')
    // Edits made before would be replaced: ask first.
    if (edited) setAsk({ what, ids, edited })
    else await run(ids, what)
  }
  const copy = async (): Promise<void> => {
    try {
      const e = await window.picx.getEdits(props.ids[0])
      if (!e) return props.note('This photo has no edits to copy.')
      copyLook(lookOf(e.params))
      props.note('Edits copied')
    } catch (err) {
      props.note(errorText(err))
    }
  }

  return (
    <>
      <MoreMenu
        items={() => [
          { label: 'Auto-fix', onClick: () => void start({ kind: 'auto' }) },
          { label: 'Copy edits', disabled: props.ids.length !== 1, onClick: () => void copy() },
          {
            label: 'Paste edits',
            disabled: !copiedLook(),
            onClick: () => {
              const look = copiedLook()
              if (look) void start({ kind: 'paste', look })
            }
          },
          { label: 'Remove edits', onClick: () => void start({ kind: 'remove' }) },
          ...(props.extra ?? [])
        ]}
      />
      {ask && (
        <Confirm
          title={ask.what.kind === 'remove' ? `Remove the edits from ${ask.edited} ${s(ask.edited)}?` : `Change ${ask.ids.length} ${s(ask.ids.length)}?`}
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
      {running && (
        <Confirm title="Changing photos…" confirmLabel="Stop" onConfirm={() => (stop.current = true)} onCancel={() => (stop.current = true)}>
          <p data-testid="batch-progress">
            {running.done + 1} of {running.total}
          </p>
          <progress max={running.total} value={running.done} />
        </Confirm>
      )}
    </>
  )
}
