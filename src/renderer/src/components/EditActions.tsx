import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { BulkUndoRun, MediaDetail, MediaItem, UserPreset } from '@shared/types'
import { lookOf } from '@shared/edits'
import { boxStrokes, groupBoxes, type Box } from '@shared/eraseAreas'
import {
  batchEdit,
  copiedLook,
  copyLook,
  editable,
  undoLastBulk,
  UNDO_CHANGED,
  type BatchEdit,
  type Turn
} from '../editor/batch'
import { ExportDialog } from '../editor/ExportDialog'
import { flagItems, rateItems } from '../lib/rateFlag'
import { errorText } from '../store'
import { Confirm } from './Confirm'
import { EnhanceDialog } from './EnhanceDialog'
import { marksSelectionNote } from './marksLimit'
import { RemoveMarksView } from './RemoveMarksView'
import { MoreMenu, type MenuEntry } from './MoreMenu'

const s = (n: number): string => (n === 1 ? 'photo' : 'photos')
/** A short stamp for ids made now (erasures). */
const newStamp = (): string => Date.now().toString(36)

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
  const [undo, setUndo] = useState<BulkUndoRun | null>(null)
  const [enhancing, setEnhancing] = useState<number[] | null>(null)
  const [removing, setRemoving] = useState<MediaItem[] | null>(null)
  const startRemoving = async (chosen: number[]): Promise<void> => {
    const { ids } = await editable(chosen)
    const why = marksSelectionNote(ids.length)
    if (why) return props.note(why)
    const items = (await Promise.all(ids.map((id) => window.picx.getMedia(id)))).filter(
      (m): m is MediaDetail => !!m
    )
    setRemoving(items)
  }
  const erase = (areas: Map<number, { boxes: Box[]; w: number; h: number }>): void => {
    setRemoving(null)
    const stamp = newStamp()
    void run([...areas.keys()], {
      kind: 'change',
      label: 'Remove text and logos',
      change: async (p, id) => {
        const a = areas.get(id)
        if (!a) return null
        // one erasure per group of touching areas: each is filled from the photo around it, not from its neighbours
        const added = groupBoxes(a.boxes, a.w, a.h)
          .map((g, i) => ({
            id: `m${stamp}${i}`,
            strokes: g.flatMap((b) => boxStrokes(b, a.w, a.h)).slice(0, 50)
          }))
          .filter((e) => e.strokes.length)
        return added.length ? { ...p, erasures: [...p.erasures, ...added].slice(-50) } : null
      }
    })
  }
  const [presets, setPresets] = useState<UserPreset[]>([])
  const alive = useRef(true)
  const refresh = (): void =>
    void Promise.all([window.picx.getBulkRun(), window.picx.listPresets()]).then(([u, p]) => {
      if (!alive.current) return
      setUndo(u)
      setPresets(p)
    })
  useEffect(() => {
    alive.current = true
    const load = (): void => refresh()
    load()
    window.addEventListener(UNDO_CHANGED, load)
    window.addEventListener('focus', load)
    return () => {
      alive.current = false
      window.removeEventListener(UNDO_CHANGED, load)
      window.removeEventListener('focus', load)
    }
  }, [])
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
  const putBack = async (): Promise<void> => {
    const r = await undoLastBulk((done, total) => total > 1 && setRunning({ done, total }))
    setRunning(null)
    props.note(
      `${r.restored} ${s(r.restored)} put back` +
        (r.skipped
          ? `; ${r.skipped} edited since ${r.skipped === 1 ? 'was left as it is' : 'were left as they are'}.`
          : '')
    )
  }
  const turn = async (chosen: number[], t: Turn): Promise<void> => {
    const { ids } = await editable(chosen)
    if (!ids.length) return props.note('Only photos can be edited this way.')
    await run(ids, { kind: 'turn', turn: t })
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
    {
      label: 'Auto-enhance…',
      onClick: () =>
        void editable(ids).then(({ ids: photos }) =>
          photos.length ? setEnhancing(photos) : props.note('Only photos can be edited this way.')
        )
    },
    { label: 'Remove text and logos…', onClick: () => void startRemoving(ids) },
    {
      label: 'Rate',
      onClick: () => {},
      submenu: [0, 1, 2, 3, 4, 5].map((n) => ({
        label: n === 0 ? 'No stars' : `${n} ${n === 1 ? 'star' : 'stars'}`,
        onClick: () => void rateItems(ids, n).then(props.note, (e) => props.note(errorText(e)))
      }))
    },
    {
      label: 'Flag',
      onClick: () => {},
      submenu: (
        [
          ['Pick', 'pick'],
          ['Reject', 'reject'],
          ['No flag', 'none']
        ] as const
      ).map(([label, f]) => ({
        label,
        onClick: () => void flagItems(ids, f).then(props.note, (e) => props.note(errorText(e)))
      }))
    },
    {
      label: 'Apply preset',
      onClick: () => {},
      submenu: presets.length
        ? presets.map((p) => ({
            label: p.name,
            onClick: () => void start(ids, { kind: 'preset', name: p.name, look: p.look })
          }))
        : [{ label: 'No presets yet', disabled: true, onClick: () => {} }]
    },
    { label: 'Rotate left', onClick: () => void turn(ids, 'left') },
    { label: 'Rotate right', onClick: () => void turn(ids, 'right') },
    { label: 'Flip horizontal', onClick: () => void turn(ids, 'flipH') },
    { label: 'Flip vertical', onClick: () => void turn(ids, 'flipV') },
    { label: 'Remove edits', onClick: () => void start(ids, { kind: 'remove' }) },
    ...(undo
      ? [
          {
            label: `Undo ${undo.label} (${undo.entries.length} ${s(undo.entries.length)})`,
            onClick: () => void putBack()
          }
        ]
      : []),
    { label: 'Export…', onClick: () => void startExport(ids) }
  ]
  if (props.entries) props.entries.current = entries

  return (
    <>
      <MoreMenu items={() => [...entries(props.ids), ...(props.extra ?? [])]} onOpen={refresh} />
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
      {removing && (
        <RemoveMarksView items={removing} onCancel={() => setRemoving(null)} onErase={erase} />
      )}
      {enhancing && <EnhanceDialog ids={enhancing} onClose={() => setEnhancing(null)} />}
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
