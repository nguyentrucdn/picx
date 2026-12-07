import { useEffect, useState } from 'react'
import type { TrashResult } from '@shared/types'
import { Confirm } from './Confirm'

/** Confirms moving items (and their linked files) to the OS trash, then reports failures. */
export function TrashDialog(props: {
  ids: number[]
  /** Replaces "Move N items to the trash?". */
  title?: string
  /** Shown above the linked-files line. */
  note?: string
  onDone(result: TrashResult | null): void
}): React.JSX.Element {
  const { ids } = props
  const [summary, setSummary] = useState<{ live: number; raw: number; original: number; other: number } | null>(null)
  const [result, setResult] = useState<TrashResult | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    window.picx.trashSummary(ids).then((s) => alive && setSummary(s))
    return () => {
      alive = false
    }
  }, [ids])

  if (result && result.failed.length)
    return (
      <Confirm title="Some items weren’t moved" confirmLabel="OK" onCancel={() => props.onDone(result)} onConfirm={() => props.onDone(result)}>
        {result.failed.map((f) => (
          <p key={f.id} data-testid="trash-failed">
            Couldn’t move to trash: {f.path.split(/[\\/]/).pop()} — this drive may not have a trash. Nothing was deleted.
          </p>
        ))}
      </Confirm>
    )

  const parts = summary
    ? [
        summary.live && `${summary.live} Live Photo video${summary.live > 1 ? 's' : ''}`,
        summary.raw && `${summary.raw} RAW file${summary.raw > 1 ? 's' : ''}`,
        summary.original && `${summary.original} unedited original${summary.original > 1 ? 's' : ''}`,
        summary.other && `${summary.other} edit sidecar${summary.other > 1 ? 's' : ''}`
      ].filter(Boolean)
    : []

  return (
    <Confirm
      title={props.title ?? `Move ${ids.length} item${ids.length > 1 ? 's' : ''} to the trash?`}
      confirmLabel={busy ? 'Moving…' : 'Move to trash'}
      danger
      confirmDisabled={!summary || busy}
      onCancel={() => props.onDone(null)}
      onConfirm={async () => {
        if (busy || !summary) return // the linked-files summary must be shown before anything moves
        setBusy(true)
        const r = await window.picx.trash(ids)
        if (r.failed.length) setResult(r)
        else props.onDone(r)
      }}
    >
      {props.note && <p>{props.note}</p>}
      <p>
        {parts.length > 0 && <>Includes {parts.join(', ')}. </>}
        You can restore them from your system trash.
      </p>
    </Confirm>
  )
}
