import { useEffect, useRef, useState } from 'react'
import type { MediaItem } from '@shared/types'
import { useGroupsVersion } from '../lib/analysis'
import { useLibraryData } from '../lib/hooks'
import { errorText, useApp } from '../store'
import { useNote } from '../lib/useNote'
import { EditActions } from './EditActions'
import { TrashDialog } from './TrashDialog'

/** Actions on the current selection: album membership (trash is added alongside). */
export function SelectionActions(props: { children?: React.ReactNode }): React.JSX.Element | null {
  const selection = useApp((s) => s.selection)
  const albumId = useApp((s) => s.query.albumId)
  const collectionId = useApp((s) => s.query.collectionId)
  const removedFrom = useApp((s) => s.query.removedFrom)
  const personId = useApp((s) => s.query.personId)
  const removedFromPerson = useApp((s) => s.query.removedFromPerson)
  const grouping = useApp((s) => !!s.query.stacks)
  const clear = useApp((s) => s.clearSelection)
  const openEditor = useApp((s) => s.openEditor)
  const [menu, setMenu] = useState(false)
  const [newName, setNewName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [albums] = useLibraryData(() => window.picx.listAlbums(), [], [])
  const ref = useRef<HTMLDivElement>(null)
  const [trashing, setTrashing] = useState<number[] | null>(null)
  const [note, showNote] = useNote()
  // The single selected photo, when it is in a group of similar photos.
  const single = selection.size === 1 ? [...selection][0] : null
  const groupsVersion = useGroupsVersion()
  const [grouped, setGrouped] = useState<MediaItem | null>(null)
  useEffect(() => {
    setGrouped(null)
    if (single == null) return
    let alive = true
    void window.picx.getMedia(single).then((m) => alive && setGrouped(m && m.groupSize > 1 ? m : null))
    return () => {
      alive = false
    }
  }, [single, groupsVersion])

  // The selected videos, oldest first, when there is nothing else.
  const [joinable, setJoinable] = useState<MediaItem[]>([])
  useEffect(() => {
    setJoinable([])
    if (selection.size < 2 || selection.size > 50) return
    let alive = true
    void (async () => {
      if (!(await window.picx.canEditVideo())) return
      const list = await Promise.all([...selection].map((id) => window.picx.getMedia(id)))
      if (alive && list.every((m) => m?.kind === 'video')) setJoinable((list as MediaItem[]).sort((a, b) => a.takenAt - b.takenAt))
    })()
    return () => {
      alive = false
    }
  }, [selection])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || useApp.getState().viewerIndex != null || useApp.getState().editing || useApp.getState().editingVideo) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && useApp.getState().selection.size) {
        e.preventDefault()
        setTrashing([...useApp.getState().selection])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setMenu(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [menu])

  if (selection.size === 0) return null
  const ids = [...selection]

  const addTo = async (id: number): Promise<void> => {
    await window.picx.addToAlbum(id, ids)
    setMenu(false)
  }

  return (
    <div className="sel-actions" ref={ref}>
      <div className="menu-wrap">
        <button onClick={() => setMenu((v) => !v)}>Add to album ▾</button>
        {menu && (
          <div className="menu" data-testid="album-menu">
            {albums.map((a) => (
              <button key={a.id} className="menu-item" onClick={() => addTo(a.id)}>
                {a.name}
              </button>
            ))}
            {newName == null ? (
              <button className="menu-item accent" onClick={() => setNewName('')}>
                + New album…
              </button>
            ) : (
              <form
                className="menu-new"
                onSubmit={async (e) => {
                  e.preventDefault()
                  try {
                    const a = await window.picx.createAlbum(newName)
                    await addTo(a.id)
                    setNewName(null)
                    setError(null)
                  } catch (err) {
                    setError(errorText(err))
                  }
                }}
              >
                <input autoFocus placeholder="Album name" value={newName} onChange={(e) => setNewName(e.target.value)} />
                {error && <div className="error">{error}</div>}
              </form>
            )}
          </div>
        )}
      </div>
      {albumId != null && (
        <button
          onClick={async () => {
            await window.picx.removeFromAlbum(albumId, ids)
            clear()
          }}
        >
          Remove from album
        </button>
      )}
      {collectionId != null && (
        <button
          title="Take out of this collection; the photos stay in your library"
          onClick={async () => {
            await window.picx.excludeFromCollection(collectionId, ids, grouping)
            clear()
          }}
        >
          Not in this collection
        </button>
      )}
      {personId != null && (
        <button
          title="Take out of this person’s photos; the photos stay in your library"
          onClick={async () => {
            await window.picx.excludeFromPerson(personId, ids, grouping)
            clear()
          }}
        >
          Not this person
        </button>
      )}
      {(removedFrom != null || removedFromPerson != null) && (
        <button
          onClick={async () => {
            if (removedFromPerson != null) await window.picx.putBackInPerson(removedFromPerson, ids)
            else await window.picx.putBackInCollection(removedFrom!, ids)
            clear()
          }}
        >
          Put back
        </button>
      )}
      {ids.length > 1 && (
        <button onClick={() => window.picx.groupTogether(ids).then(clear)} title="Put the selected photos in one similar group">
          Group together
        </button>
      )}
      {grouped && (
        <button onClick={() => useApp.getState().reviewGroupOf(grouped)} title="Review this photo’s group of similar photos">
          Review group
        </button>
      )}
      {joinable.length > 1 && (
        <button title="Make one video of these" onClick={() => useApp.setState({ editingVideo: joinable[0], joining: joinable.slice(1) })}>
          Join videos
        </button>
      )}
      {ids.length === 1 && (
        <button
          data-testid="edit-selection"
          onClick={async () => {
            const m = await window.picx.getMedia(ids[0])
            if (m && m.kind === 'photo' && m.thumbState === 'ready') openEditor(m)
            else if (m?.kind === 'video') {
              if (await window.picx.canEditVideo()) useApp.setState({ editingVideo: m })
              else showNote('Videos can only be edited on a Mac.')
            }
          }}
        >
          Edit
        </button>
      )}
      <EditActions ids={ids} note={showNote} extra={[{ label: 'Analyse selection', onClick: () => void window.picx.analyze({ kind: 'ids', ids }, 'full') }]} />
      {note && (
        <div className="viewer-note app-note" role="status">
          {note}
        </div>
      )}
      <button className="danger" onClick={() => setTrashing(ids)} title="Move to trash (Delete)">
        Move to trash
      </button>
      {props.children}
      {trashing && (
        <TrashDialog
          ids={trashing}
          onDone={() => {
            setTrashing(null)
            clear()
          }}
        />
      )}
    </div>
  )
}
