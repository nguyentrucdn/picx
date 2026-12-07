import { useEffect, useState } from 'react'
import { useGroupsVersion } from '../lib/analysis'
import { useApp, type View } from '../store'

const ITEMS: { view: View; label: string; icon: string }[] = [
  { view: 'library', label: 'Library', icon: '▦' },
  { view: 'folders', label: 'Folders', icon: '▤' },
  { view: 'albums', label: 'Albums', icon: '❒' },
  { view: 'similar', label: 'Similar', icon: '◫' },
  { view: 'trash', label: 'Trash log', icon: '⌫' },
  { view: 'settings', label: 'Settings', icon: '⚙' }
]

export function Sidebar(): React.JSX.Element {
  const view = useApp((s) => s.view)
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
    </nav>
  )
}
