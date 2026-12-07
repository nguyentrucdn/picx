import { useEffect, useState } from 'react'
import type { Collection } from '@shared/types'
import { useLibraryData } from '../lib/hooks'
import { errorText, useApp } from '../store'
import { Confirm } from './Confirm'
import { LibraryView } from './LibraryView'

/** Photos picx gathered by itself: ready-made topics, and searches the user saved. */
export function CollectionsView(): React.JSX.Element {
  const [collections, reload] = useLibraryData(() => window.picx.listCollections(), [], null as Collection[] | null)
  const showGrid = useApp((s) => s.showGrid)
  const [showHidden, setShowHidden] = useState(false)
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null)
  const [deleting, setDeleting] = useState<Collection | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => void window.picx.refreshCollections(), [])

  const guard = async (fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn()
      setError(null)
      reload()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const hidden = collections?.filter((c) => c.hidden).length ?? 0
  const shown = collections?.filter((c) => showHidden || !c.hidden)

  return (
    <div className="main">
      <div className="toolbar">
        <h1>Collections</h1>
        <div className="spacer" />
        {hidden > 0 && <button onClick={() => setShowHidden((v) => !v)}>{showHidden ? 'Don’t show hidden' : `Show hidden (${hidden})`}</button>}
      </div>
      {error && <div className="error" style={{ padding: '0 16px' }}>{error}</div>}
      {shown?.length === 0 && <div className="empty">No collections yet. They appear as picx analyzes your photos.</div>}
      <div className="album-grid">
        {shown?.map((c) => (
          <div key={c.id} className={`album-card ${c.hidden ? 'hidden-card' : ''}`}>
            <div className="cover" onClick={() => showGrid({ collectionId: c.id }, c.name, 'collections')}>
              {c.coverId ? <img src={`picx://thumb/${c.coverId}`} alt="" /> : <span>Empty</span>}
            </div>
            {renaming?.id === c.id ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  await guard(() => window.picx.renameCollection(c.id, renaming.name))
                  setRenaming(null)
                }}
              >
                <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} onBlur={() => setRenaming(null)} />
              </form>
            ) : (
              <div className="album-meta">
                <span className="name" title={c.name} onDoubleClick={() => setRenaming({ id: c.id, name: c.name })}>
                  {c.name}
                </span>
                <span className="n">{c.count.toLocaleString()}</span>
                <button className="ghost small" title="Rename" onClick={() => setRenaming({ id: c.id, name: c.name })}>
                  ✎
                </button>
                <button
                  className="ghost small"
                  title={c.hidden ? 'Show again' : 'Hide'}
                  onClick={() => guard(() => window.picx.setCollectionHidden(c.id, !c.hidden))}
                >
                  {c.hidden ? '◉' : '⊘'}
                </button>
                {c.kind === 'search' && (
                  <button className="ghost small danger" title="Delete collection" onClick={() => setDeleting(c)}>
                    ✕
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {deleting && (
        <Confirm
          title={`Delete the collection “${deleting.name}”?`}
          confirmLabel="Delete collection"
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            await guard(() => window.picx.deleteCollection(deleting.id))
            setDeleting(null)
          }}
        >
          <p>The photos stay in your library and on disk.</p>
        </Confirm>
      )}
    </div>
  )
}

/** One collection's photos, or the photos the user took out of it. */
export function CollectionGrid(): React.JSX.Element {
  const id = useApp((s) => s.query.collectionId)
  const removedFrom = useApp((s) => s.query.removedFrom)
  const showGrid = useApp((s) => s.showGrid)
  const setView = useApp((s) => s.setView)
  const [collections] = useLibraryData(() => window.picx.listCollections(), [], [] as Collection[])
  const c = collections.find((x) => x.id === (removedFrom ?? id))
  return (
    <LibraryView
      key={removedFrom != null ? 'removed' : 'in'}
      onBack={() => (removedFrom != null && c ? showGrid({ collectionId: c.id }, c.name, 'collections') : setView('collections'))}
      toolbarStart={
        removedFrom == null && c && c.removed > 0 ? (
          <button
            className="ghost"
            onClick={() => showGrid({ removedFrom: c.id, stacks: false }, `${c.name}: removed photos`, 'collections')}
          >
            Removed photos ({c.removed.toLocaleString()})
          </button>
        ) : undefined
      }
    />
  )
}
