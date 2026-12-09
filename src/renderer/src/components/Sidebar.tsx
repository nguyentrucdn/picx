import { useEffect, useState } from 'react'
import { useGroupsVersion } from '../lib/analysis'
import { usePhones, usePhoneSync } from '../lib/hooks'
import { phoneLine } from './PhoneView'
import { syncLine } from '../lib/syncLine'
import { useApp, type View } from '../store'

const ITEMS: { view: View; label: string; icon: string }[] = [
  { view: 'library', label: 'Library', icon: '▦' },
  { view: 'folders', label: 'Folders', icon: '▤' },
  { view: 'albums', label: 'Albums', icon: '❒' },
  { view: 'collections', label: 'Collections', icon: '✦' },
  { view: 'similar', label: 'Similar', icon: '◫' },
  { view: 'clipboard', label: 'Clipboard', icon: '⎘' },
  { view: 'trash', label: 'Trash log', icon: '⌫' },
  { view: 'settings', label: 'Settings', icon: '⚙' }
]

export function Sidebar(): React.JSX.Element {
  const view = useApp((s) => s.view)
  const phoneId = useApp((s) => s.phoneId)
  const showPhone = useApp((s) => s.showPhone)
  const phones = usePhones()
  const sync = usePhoneSync()
  const setView = useApp((s) => s.setView)
  const groupsVersion = useGroupsVersion()
  const [toReview, setToReview] = useState(0)
  useEffect(() => {
    window.picx.countGroups({ needsReview: true }).then(setToReview)
  }, [groupsVersion])
  return (
    <nav className="sidebar">
      <div className="brand">picx</div>
      {ITEMS.map((it) => (
        <button key={it.view} className={`nav ${view === it.view ? 'active' : ''}`} onClick={() => setView(it.view)}>
          <span>{it.icon}</span> {it.label}
          {it.view === 'similar' && toReview > 0 && (
            <span className="count" data-testid="similar-count">
              {toReview.toLocaleString()}
            </span>
          )}
        </button>
      ))}
      <div className="nav-section">Devices</div>
      {phones.map((p) => (
        <button
          key={p.id}
          className={`nav phone-nav ${view === 'phone' && phoneId === p.id ? 'active' : ''}`}
          onClick={() => showPhone(p.id)}
          data-testid="phone-nav"
          title={phoneLine(p)}
        >
          <span>📱</span>
          <span className="phone-nav-text">
            {p.name}
            <small>{phoneLine(p)}</small>
          </span>
          {p.pendingRemovals > 0 && <span className="count">{p.pendingRemovals.toLocaleString()}</span>}
        </button>
      ))}
      <button className={`nav phone-nav ${view === 'sync' ? 'active' : ''}`} onClick={() => setView('sync')} data-testid="sync-nav">
        <span>⇄</span>
        <span className="phone-nav-text">
          Send to phone
          {sync?.on && <small>{syncLine(sync)}</small>}
        </span>
      </button>
    </nav>
  )
}
