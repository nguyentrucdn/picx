import { useEffect, useMemo, useRef, useState } from 'react'
import type { TimelineBucket } from '@shared/types'
import { modelBytes, type ModelInfo } from '@shared/models'
import { useContentSearch } from '../lib/contentSearch'
import { useLibraryData } from '../lib/hooks'
import { MediaPages } from '../lib/mediaPages'
import { useApp } from '../store'
import { SaveSearch } from './SaveSearch'
import { SearchBar } from './SearchBar'
import { SelectionActions } from './SelectionActions'
import { SortMenu } from './SortMenu'
import { TimelineGrid } from './TimelineGrid'
import { Viewer } from './Viewer'

export function LibraryView(props: {
  toolbarExtra?: React.ReactNode
  /** Always shown in the toolbar (toolbarExtra only shows with a selection). */
  toolbarStart?: React.ReactNode
  onBack?: () => void
}): React.JSX.Element {
  const query = useApp((s) => s.query)
  const view = useApp((s) => s.view)
  const setGroupSimilar = useApp((s) => s.setGroupSimilar)
  const title = useApp((s) => s.title)
  const selection = useApp((s) => s.selection)
  const viewerIndex = useApp((s) => s.viewerIndex)
  const viewerSeq = useApp((s) => s.viewerTarget?.seq)
  const qKey = JSON.stringify(query)
  const content = useContentSearch()
  const headers = query.sort !== 'album' || query.search != null
  const pages = useMemo(() => new MediaPages(query), [qKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const [lastViewed, setLastViewed] = useState<number | null>(null)

  // While the viewer is open the list is frozen, so the photo on screen (and the one a rating
  // applies to) cannot shift when scans add items; it refreshes when the viewer closes.
  const viewerOpen = useRef(false)
  const deferred = useRef(false)
  const [frozenCount, setFrozenCount] = useState(0)

  const [data, reload] = useLibraryData<{ buckets: TimelineBucket[]; count: number } | null>(
    async () => {
      if (viewerOpen.current) deferred.current = true
      else pages.invalidate()
      if (headers) {
        const buckets = await window.picx.timeline(query)
        return { buckets, count: buckets.reduce((n, b) => n + b.count, 0) }
      }
      const count = await window.picx.countMedia(query)
      return { buckets: [{ key: '', count }], count }
    },
    [qKey],
    null
  )

  // After "Show folder": scroll to the item once this grid's data is in.
  const focusId = useApp((s) => s.focusId)
  useEffect(() => {
    if (focusId == null || !data) return
    let alive = true
    void window.picx.mediaPosition(query, focusId).then((i) => {
      if (!alive) return
      if (i >= 0) setLastViewed(i)
      useApp.setState({ focusId: null })
    })
    return () => {
      alive = false
    }
  }, [focusId, data, qKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (viewerIndex != null) {
      if (!viewerOpen.current) setFrozenCount(data?.count ?? 0)
      viewerOpen.current = true
      setLastViewed(viewerIndex)
    } else if (viewerOpen.current) {
      viewerOpen.current = false
      if (deferred.current) {
        deferred.current = false
        reload()
      }
    }
  }, [viewerIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="main">
      <div className="toolbar">
        {props.onBack && (
          <button className="ghost" onClick={props.onBack} title="Back">
            ‹
          </button>
        )}
        <h1 title={title}>{title.length > 60 ? '…' + title.slice(-58) : title}</h1>
        <span className="count">
          {data ? `${data.count.toLocaleString()} items` : ''}
          {selection.size > 0 && ` · ${selection.size} selected`}
        </span>
        {props.toolbarStart}
        {view !== 'folders' && query.removedFrom == null && query.removedFromPerson == null && (
          <label className="check" title="Show only the best photo of each group of similar photos">
            <input type="checkbox" checked={!!query.stacks} onChange={(e) => setGroupSimilar(e.target.checked)} />
            Group similar photos
          </label>
        )}
        <SortMenu />
        <div className="spacer" />
        <SelectionActions>{props.toolbarExtra}</SelectionActions>
        <SearchBar />
      </div>
      {content.unavailable && <div className="search-note">Content search isn’t available.</div>}
      {content.unanalyzed > 0 && (
        <div className="search-note">
          {content.unanalyzed.toLocaleString()} {content.unanalyzed === 1 ? 'photo' : 'photos'} not analyzed yet.
        </div>
      )}
      {content.unread > 0 && (
        <div className="search-note" data-testid="unread-note">
          Reading the words in photos: {content.unread.toLocaleString()} to go.
        </div>
      )}
      {data && data.count === 0 ? (
        <div className="empty">
          {content.searching ? 'Searching…' : query.text?.trim() ? 'No matches.' : 'Nothing here yet.'}
          {!content.searching && query.text?.trim() && <TextModelHint />}
        </div>
      ) : (
        data && (
          <TimelineGrid
            pages={pages}
            buckets={data.buckets}
            headers={headers}
            scrollToIndex={viewerIndex == null ? lastViewed : null}
            headerExtra={(key) => key === 'content' && query.text && <SaveSearch key={query.text} text={query.text.trim()} />}
          />
        )
      )}
      {viewerIndex != null && data && <Viewer key={viewerSeq ?? 0} pages={pages} count={frozenCount || data.count} />}
    </div>
  )
}

/** After a search found nothing: words in photos can be searched too, once the text model is downloaded. */
function TextModelHint(): React.JSX.Element | null {
  const [model, setModel] = useState<ModelInfo | null>(null)
  useEffect(() => {
    let alive = true
    const load = (): void =>
      void window.picx
        .listModels()
        .then((l) => alive && setModel(l.find((m) => m.entry.use === 'text' && m.listed && m.supported) ?? null))
    load()
    const off = window.picx.onModels(load)
    return () => {
      alive = false
      off()
    }
  }, [])
  if (!model || model.state.kind === 'ready') return null
  return (
    <p className="muted" data-testid="text-model-hint">
      Words in photos (signs, screenshots, documents) can be searched too.{' '}
      <button
        className="link"
        disabled={model.state.kind === 'downloading'}
        onClick={() => void window.picx.addModel(model.entry.id)}
      >
        {model.state.kind === 'downloading'
          ? `Downloading ${model.entry.name}… ${Math.round(model.state.fraction * 100)} %`
          : `Download ${model.entry.name} (${Math.max(1, Math.round(modelBytes(model.entry) / 1e6))} MB)`}
      </button>
    </p>
  )
}
