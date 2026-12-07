import { useEffect, useState } from 'react'
import type { Collection, Person } from '@shared/types'
import { useLibraryData } from '../lib/hooks'
import { errorText, useApp } from '../store'
import { Confirm } from './Confirm'
import { LibraryView } from './LibraryView'
import { PeopleSection } from './PeopleSection'

/** Photos picx gathered by itself: ready-made topics, and searches the user saved. */
export function CollectionsView(): React.JSX.Element {
  const [collections, reload] = useLibraryData(() => window.picx.listCollections(), [], null as Collection[] | null)
  const [people, reloadPeople] = useLibraryData(
    async () => ({ on: (await window.picx.getSettings()).findPeople, list: await window.picx.listPeople() }),
    [],
    null as { on: boolean; list: Person[] } | null
  )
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

  const hidden = (collections?.filter((c) => c.hidden).length ?? 0) + (people?.list.filter((p) => p.hidden).length ?? 0)
  const shown = collections?.filter((c) => showHidden || !c.hidden)

  return (
    <div className="main">
      <div className="toolbar">
        <h1>Collections</h1>
        <div className="spacer" />
        {hidden > 0 && <button onClick={() => setShowHidden((v) => !v)}>{showHidden ? 'Don’t show hidden' : `Show hidden (${hidden})`}</button>}
      </div>
      {error && <div className="error" style={{ padding: '0 16px' }}>{error}</div>}
      <div className="collections-scroll">
      {people && <PeopleSection on={people.on} people={people.list} showHidden={showHidden} onChanged={reloadPeople} />}
      <h2 className="section-title">Topics</h2>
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

/** One collection's or person's photos, or the photos the user took out of it. */
export function CollectionGrid(): React.JSX.Element {
  const query = useApp((s) => s.query)
  const showGrid = useApp((s) => s.showGrid)
  const setView = useApp((s) => s.setView)
  const person = query.personId ?? query.removedFromPerson
  const id = query.collectionId ?? query.removedFrom
  const removed = query.removedFrom != null || query.removedFromPerson != null
  const [here] = useLibraryData(
    async (): Promise<{ name: string; removed: number } | null> => {
      if (person != null) {
        const p = (await window.picx.listPeople()).find((x) => x.id === person)
        return p ? { name: p.name ?? 'Unnamed person', removed: p.removed } : null
      }
      return (await window.picx.listCollections()).find((x) => x.id === id) ?? null
    },
    [person, id],
    null
  )
  return (
    <LibraryView
      key={removed ? 'removed' : 'in'}
      onBack={() =>
        removed && here ? showGrid(person != null ? { personId: person } : { collectionId: id }, here.name, 'collections') : setView('collections')
      }
      toolbarStart={
        !removed && here && here.removed > 0 ? (
          <button
            className="ghost"
            onClick={() =>
              showGrid(
                { ...(person != null ? { removedFromPerson: person } : { removedFrom: id }), stacks: false },
                `${here.name}: removed photos`,
                'collections'
              )
            }
          >
            Removed photos ({here.removed.toLocaleString()})
          </button>
        ) : undefined
      }
    />
  )
}
