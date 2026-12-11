import { FILE_MANAGER } from '../lib/fileManager'
import { useEffect, useState } from 'react'
import type { MediaDetail } from '@shared/types'
import { useApp } from '../store'
import { Confirm } from './Confirm'

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

const ROLE: Record<string, string> = { live_video: 'Live Photo video', raw: 'RAW file', aae: 'Edit sidecar' }

export function InfoPanel(props: { id: number; version: number }): React.JSX.Element {
  const [d, setD] = useState<MediaDetail | null>(null)
  const [reverting, setReverting] = useState(false)
  const lastEdit = useApp((s) => s.lastEdit)
  useEffect(() => {
    let alive = true
    window.picx.getMedia(props.id).then((m) => alive && setD(m))
    return () => {
      alive = false
    }
  }, [props.id, props.version, lastEdit])
  if (!d) return <aside className="info" />
  const rows: [string, React.ReactNode][] = [
    ['Name', d.name],
    ['Taken', new Date(d.takenAt).toLocaleString()],
    ['Dimensions', d.width && d.height ? `${d.width} × ${d.height}` : '—'],
    ['Size', bytes(d.size)],
    ['Camera', [d.cameraMake, d.cameraModel].filter(Boolean).join(' ') || '—'],
    [
      'Location',
      d.lat != null && d.lon != null ? (
        <>
          {d.place && (
            <button
              className="link"
              data-testid="info-place"
              title="Show every photo taken here"
              onClick={() => {
                const app = useApp.getState()
                app.setView('library')
                app.setQuery({ text: d.place!.split(',')[0] })
              }}
            >
              {d.place}
            </button>
          )}
          <span className={d.place ? 'muted coords' : undefined}>
            {`${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}`}
          </span>
        </>
      ) : (
        '—'
      )
    ],
    ['Rating', d.rating ? '★'.repeat(d.rating) : '—'],
    ['Flag', d.flag === 'none' ? '—' : d.flag === 'pick' ? 'Pick' : 'Reject'],
    ['Edited', d.editVersion > 0 ? 'Yes' : '—']
  ]
  return (
    <aside className="info" data-testid="info">
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd data-testid={`info-${k.toLowerCase()}`}>{v}</dd>
          </div>
        ))}
        <div>
          <dt>File</dt>
          <dd className="path">{d.path}</dd>
        </div>
      </dl>
      <button onClick={() => window.picx.revealInFolder(d.id)}>Show in {FILE_MANAGER}</button>
      {d.editVersion > 0 && (
        <button onClick={() => setReverting(true)} data-testid="revert">
          Revert to original
        </button>
      )}
      {reverting && (
        <Confirm
          title="Revert to original?"
          confirmLabel="Revert"
          danger
          onCancel={() => setReverting(false)}
          onConfirm={async () => {
            setReverting(false)
            await window.picx.revertEdits(d.id)
            useApp.setState({ lastEdit: { id: d.id, version: 0 } })
          }}
        >
          <p>Your edits to this photo will be removed. The original file was never changed.</p>
        </Confirm>
      )}
      {d.companions.length > 0 && (
        <>
          <h4>Linked files</h4>
          <ul>
            {d.companions.map((c) => (
              <li key={c.path} title={c.path}>
                {ROLE[c.role]} · {c.path.split(/[\\/]/).pop()}
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  )
}
