import { useState } from 'react'
import type { Album } from '@shared/types'
import { useLibraryData } from '../lib/hooks'
import { errorText, useApp } from '../store'
import { Confirm } from './Confirm'

export function AlbumsView(): React.JSX.Element {
  const [albums, reload] = useLibraryData(() => window.picx.listAlbums(), [], null as Album[] | null)
  const showGrid = useApp((s) => s.showGrid)
  const [creating, setCreating] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null)
  const [deleting, setDeleting] = useState<Album | null>(null)
  const [error, setError] = useState<string | null>(null)

  const guard = async (fn: () => Promise<unknown>): Promise<boolean> => {
    try {
      await fn()
      setError(null)
      reload()
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    }
  }

  return (
    <div className="main">
      <div className="toolbar">
        <h1>Albums</h1>
        <div className="spacer" />
        {creating == null ? (
          <button className="primary" onClick={() => setCreating('')}>
            New album
          </button>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (await guard(() => window.picx.createAlbum(creating))) setCreating(null)
            }}
          >
            <input autoFocus placeholder="Album name" value={creating} onChange={(e) => setCreating(e.target.value)} onBlur={() => !creating && setCreating(null)} />
          </form>
        )}
      </div>
      {error && <div className="error" style={{ padding: '0 16px' }}>{error}</div>}
      {albums?.length === 0 && <div className="empty">No albums yet. Select photos and choose “Add to album”, or create one here.</div>}
      <div className="album-grid">
        {albums?.map((a) => (
          <div key={a.id} className="album-card">
            <div className="cover" onClick={() => showGrid({ albumId: a.id }, a.name, 'albums')}>
              {a.coverId ? <img src={`picx://thumb/${a.coverId}`} alt="" /> : <span>Empty</span>}
            </div>
            {renaming?.id === a.id ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (await guard(() => window.picx.renameAlbum(a.id, renaming.name))) setRenaming(null)
                }}
              >
                <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: a.id, name: e.target.value })} onBlur={() => setRenaming(null)} />
              </form>
            ) : (
              <div className="album-meta">
                <span className="name" onDoubleClick={() => setRenaming({ id: a.id, name: a.name })}>
                  {a.name}
                </span>
                <span className="n">{a.count}</span>
                <button className="ghost small" title="Rename" onClick={() => setRenaming({ id: a.id, name: a.name })}>
                  ✎
                </button>
                <button className="ghost small danger" title="Delete album" onClick={() => setDeleting(a)}>
                  ✕
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      {deleting && (
        <Confirm
          title={`Delete the album “${deleting.name}”?`}
          confirmLabel="Delete album"
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            await guard(() => window.picx.deleteAlbum(deleting.id))
            setDeleting(null)
          }}
        >
          <p>The photos stay in your library and on disk.</p>
        </Confirm>
      )}
    </div>
  )
}
