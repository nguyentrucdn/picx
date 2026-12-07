import type { TrashLogEntry } from '@shared/types'
import { useLibraryData } from '../lib/hooks'

export function TrashLogView(): React.JSX.Element {
  const [entries] = useLibraryData(() => window.picx.listTrashLog(), [], null as TrashLogEntry[] | null)
  return (
    <div className="main">
      <div className="toolbar">
        <h1>Trash log</h1>
        <span className="count">Items picx moved to your system trash. Restore them from the system trash.</span>
      </div>
      <div className="list">
        {entries?.length === 0 && <div className="empty">Nothing has been moved to the trash.</div>}
        {entries?.map((e) => (
          <div className="row" key={e.id}>
            <span className="path" title={e.path}>
              {e.path}
            </span>
            {e.companionPaths.length > 0 && <span className="badge">+{e.companionPaths.length} linked</span>}
            <span className="badge">{new Date(e.trashedAt).toLocaleString()}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
