import { useEffect, useState } from 'react'
import type { QuickInfo } from '@shared/types'
import { bytes } from './InfoPanel'

/** What the file says about a photo or video opened from outside the library. */
export function QuickInfoPanel(props: { token: string }): React.JSX.Element {
  const [got, setGot] = useState<{ token: string; info: QuickInfo | null } | null>(null)
  useEffect(() => {
    let alive = true
    const set = (info: QuickInfo | null): void => void (alive && setGot({ token: props.token, info }))
    window.picx.quickInfo(props.token).then(set, () => set(null))
    return () => {
      alive = false
    }
  }, [props.token])
  if (got?.token !== props.token) return <aside className="info" />
  const d = got.info
  if (!d) return <aside className="info">This file can’t be read.</aside>
  const rows: [string, string][] = [
    ['Name', d.name],
    ['Date', new Date(d.takenAt).toLocaleString()],
    ['Dimensions', d.width && d.height ? `${d.width} × ${d.height}` : '—'],
    ['Size', bytes(d.size)],
    ['Camera', [d.cameraMake, d.cameraModel].filter(Boolean).join(' ') || '—'],
    ['Location', d.lat != null && d.lon != null ? `${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}` : '—']
  ]
  return (
    <aside className="info" data-testid="quick-info">
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
        <div>
          <dt>File</dt>
          <dd className="path">{d.path}</dd>
        </div>
      </dl>
    </aside>
  )
}
