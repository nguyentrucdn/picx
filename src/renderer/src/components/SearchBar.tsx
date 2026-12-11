import { useEffect, useState } from 'react'
import type { Flag, MediaKind } from '@shared/types'
import { useLibraryData } from '../lib/hooks'
import { useApp } from '../store'

function toDay(ms?: number): string {
  if (ms == null) return ''
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function fromDay(v: string, endOfDay: boolean): number | undefined {
  if (!v) return undefined
  const [y, m, d] = v.split('-').map(Number)
  return endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 999).getTime() : new Date(y, m - 1, d).getTime()
}

export function SearchBar(): React.JSX.Element {
  const query = useApp((s) => s.query)
  const setQuery = useApp((s) => s.setQuery)
  const [text, setText] = useState(query.text ?? '')
  const [open, setOpen] = useState(false)
  const [cameras] = useLibraryData(() => window.picx.listCameras(), [], [] as string[])

  // searched from elsewhere (a place in the Info panel): show it here
  const [shown, setShown] = useState(query.text ?? '')
  if ((query.text ?? '') !== shown) {
    setShown(query.text ?? '')
    setText(query.text ?? '')
  }
  useEffect(() => {
    const t = setTimeout(() => {
      if ((query.text ?? '') !== text) setQuery({ text: text || undefined })
    }, 300)
    return () => clearTimeout(t)
  }, [text]) // eslint-disable-line react-hooks/exhaustive-deps

  const active =
    [query.kind, query.minRating, query.flag, query.dateFrom, query.dateTo, query.camera, query.edited].filter((v) => v != null).length +
    (query.sort === 'taken_asc' ? 1 : 0)

  return (
    <div className="searchbar">
      <input
        type="search"
        placeholder="Search photos by content, place, words, name, folder, camera"
        value={text}
        onChange={(e) => setText(e.target.value)}
        data-testid="search"
      />
      <button className={active ? 'active' : ''} onClick={() => setOpen((v) => !v)}>
        Filters{active ? ` · ${active}` : ''}
      </button>
      {open && (
        <div className="filters" data-testid="filters">
          <label>
            Type
            <select value={query.kind ?? ''} onChange={(e) => setQuery({ kind: (e.target.value || undefined) as MediaKind | undefined })}>
              <option value="">All</option>
              <option value="photo">Photos</option>
              <option value="video">Videos</option>
            </select>
          </label>
          <label>
            Rating
            <select value={query.minRating ?? ''} onChange={(e) => setQuery({ minRating: e.target.value ? Number(e.target.value) : undefined })}>
              <option value="">Any</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {'★'.repeat(n)}
                  {n < 5 ? ' or more' : ''}
                </option>
              ))}
            </select>
          </label>
          <label>
            Flag
            <select value={query.flag ?? ''} onChange={(e) => setQuery({ flag: (e.target.value || undefined) as Flag | undefined })}>
              <option value="">Any</option>
              <option value="pick">Picks</option>
              <option value="reject">Rejects</option>
              <option value="none">Unflagged</option>
            </select>
          </label>
          <label>
            Edits
            <select data-testid="filter-edited" value={query.edited ? 'yes' : ''} onChange={(e) => setQuery({ edited: e.target.value === 'yes' || undefined })}>
              <option value="">Any</option>
              <option value="yes">Edited</option>
            </select>
          </label>
          <label>
            Camera
            <select value={query.camera ?? ''} onChange={(e) => setQuery({ camera: e.target.value || undefined })}>
              <option value="">Any</option>
              {cameras.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label>
            From
            <input type="date" value={toDay(query.dateFrom)} onChange={(e) => setQuery({ dateFrom: fromDay(e.target.value, false) })} />
          </label>
          <label>
            To
            <input type="date" value={toDay(query.dateTo)} onChange={(e) => setQuery({ dateTo: fromDay(e.target.value, true) })} />
          </label>
          <label>
            Order
            <select value={query.sort} onChange={(e) => setQuery({ sort: e.target.value as 'taken_desc' | 'taken_asc' })}>
              <option value="taken_desc">Newest first</option>
              <option value="taken_asc">Oldest first</option>
            </select>
          </label>
          <button
            className="ghost"
            onClick={() => setQuery({ kind: undefined, minRating: undefined, flag: undefined, edited: undefined, camera: undefined, dateFrom: undefined, dateTo: undefined, sort: 'taken_desc' })}
          >
            Clear
          </button>
        </div>
      )}
    </div>
  )
}
