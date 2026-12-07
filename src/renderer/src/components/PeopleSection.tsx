import { useState } from 'react'
import type { Person } from '@shared/types'
import { errorText, useApp } from '../store'
import { Confirm } from './Confirm'

const same = (a: string | null, b: string): boolean => !!a && a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase()

/** People in the photos: off until the user asks for it. */
export function PeopleSection(props: { on: boolean; people: Person[]; showHidden: boolean; onChanged(): void }): React.JSX.Element {
  const { people } = props
  const showGrid = useApp((s) => s.showGrid)
  const [naming, setNaming] = useState<{ id: number; name: string } | null>(null)
  const [sameName, setSameName] = useState<{ person: Person; other: Person; name: string } | null>(null)
  const [merging, setMerging] = useState<Person | null>(null)
  const [ticked, setTicked] = useState<Set<number>>(new Set())
  const [error, setError] = useState<string | null>(null)

  const run = async (fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn()
      setError(null)
      props.onChanged()
    } catch (e) {
      setError(errorText(e))
    }
  }

  if (!props.on)
    return (
      <div className="people-offer">
        <div>
          <strong>Find people in your photos.</strong>
          <p>picx groups photos by the faces in them, so you can see everyone’s photos together. Face data stays on this computer.</p>
        </div>
        <button className="primary" onClick={() => run(() => window.picx.setFindPeople(true))}>
          Find people
        </button>
      </div>
    )

  const save = async (p: Person, name: string): Promise<void> => {
    setNaming(null)
    if (name.trim() === (p.name ?? '')) return
    await run(() => window.picx.namePerson(p.id, name))
    const other = people.find((x) => x.id !== p.id && same(x.name, name))
    if (other) setSameName({ person: p, other, name: name.trim() })
  }

  const shown = people.filter((p) => props.showHidden || !p.hidden)
  return (
    <>
      <h2 className="section-title">People</h2>
      {error && <div className="error" style={{ padding: '0 16px' }}>{error}</div>}
      {shown.length === 0 && <div className="empty small">No people found yet. They appear as picx looks through your photos.</div>}
      <div className="people-grid">
        {shown.map((p) => (
          <div key={p.id} className={`album-card person ${p.hidden ? 'hidden-card' : ''}`} data-testid="person">
            <div className="cover" onClick={() => showGrid({ personId: p.id }, p.name ?? 'Unnamed person', 'collections')}>
              {p.faceId != null ? <img src={`picx://face/${p.faceId}`} alt={p.name ?? 'Unnamed person'} /> : <span>No photos</span>}
            </div>
            {naming?.id === p.id ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void save(p, naming.name)
                }}
              >
                <input
                  autoFocus
                  placeholder="Name"
                  value={naming.name}
                  onChange={(e) => setNaming({ id: p.id, name: e.target.value })}
                  onKeyDown={(e) => e.key === 'Escape' && setNaming(null)}
                  onBlur={() => setNaming(null)}
                />
              </form>
            ) : (
              <div className="album-meta">
                {p.name ? (
                  <span className="name" title={p.name} onDoubleClick={() => setNaming({ id: p.id, name: p.name! })}>
                    {p.name}
                  </span>
                ) : (
                  <button className="ghost small add-name" onClick={() => setNaming({ id: p.id, name: '' })}>
                    Add name
                  </button>
                )}
                <span className="n">{p.count.toLocaleString()}</span>
                {p.name && (
                  <button className="ghost small" title="Rename" onClick={() => setNaming({ id: p.id, name: p.name! })}>
                    ✎
                  </button>
                )}
                {people.length > 1 && (
                  <button
                    className="ghost small"
                    title="Merge with…"
                    onClick={() => {
                      setTicked(new Set())
                      setMerging(p)
                    }}
                  >
                    ⧉
                  </button>
                )}
                <button className="ghost small" title={p.hidden ? 'Show again' : 'Hide'} onClick={() => run(() => window.picx.setPersonHidden(p.id, !p.hidden))}>
                  {p.hidden ? '◉' : '⊘'}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      {sameName && (
        <Confirm
          title={`You already have someone called ${sameName.other.name}`}
          confirmLabel="Merge"
          cancelLabel="Keep both"
          focusCancel
          onCancel={() => setSameName(null)}
          onConfirm={() => {
            const { person, other } = sameName
            setSameName(null)
            void run(() => window.picx.mergePeople(other.id, [person.id]))
          }}
        >
          <p>Are they the same person? Merging puts all their photos together and can’t be undone.</p>
        </Confirm>
      )}
      {merging && (
        <Confirm
          title={`Who else is ${merging.name ?? 'this person'}?`}
          confirmLabel="Merge"
          confirmDisabled={ticked.size === 0}
          onCancel={() => setMerging(null)}
          onConfirm={() => {
            const into = merging.id
            setMerging(null)
            void run(() => window.picx.mergePeople(into, [...ticked]))
          }}
        >
          <p>Their photos are put together. This can’t be undone.</p>
          <ul className="merge-list">
            {people
              .filter((x) => x.id !== merging.id)
              .map((x) => (
                <li key={x.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={ticked.has(x.id)}
                      onChange={() =>
                        setTicked((t) => {
                          const next = new Set(t)
                          if (!next.delete(x.id)) next.add(x.id)
                          return next
                        })
                      }
                    />
                    {x.faceId != null && <img src={`picx://face/${x.faceId}`} alt="" />}
                    {x.name ?? 'Unnamed'} <span className="muted">· {x.count.toLocaleString()}</span>
                  </label>
                </li>
              ))}
          </ul>
        </Confirm>
      )}
    </>
  )
}
