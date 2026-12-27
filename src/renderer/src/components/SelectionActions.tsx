import { useCallback, useEffect, useRef, useState } from 'react'
import type { MediaItem } from '@shared/types'
import { useGroupsVersion } from '../lib/analysis'
import { useLibraryData } from '../lib/hooks'
import { errorText, useApp } from '../store'
import { isCopyKey, useNote } from '../lib/useNote'
import { copyItems } from '../lib/copyFiles'
import { flagItems, rateItems, reviewKeyAction } from '../lib/rateFlag'
import { reviewKeyAllowed } from '../lib/reviewKeys'
import { FILE_MANAGER } from '../lib/fileManager'
import { showMenu, TILE_MENU, type MenuAction } from '../lib/contextMenu'
import type { MenuEntry } from './MoreMenu'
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
  const clear = useApp((s) => s.clearSelection)
  const openEditor = useApp((s) => s.openEditor)
  const [menu, setMenu] = useState(false)
  const [newName, setNewName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [albums] = useLibraryData(() => window.picx.listAlbums(), [], [])
  const ref = useRef<HTMLDivElement>(null)
  const [trashing, setTrashing] = useState<number[] | null>(null)
  const [note, showNote] = useNote()
  const copy = useCallback(
    (ids: number[]) =>
      void copyItems(ids, showNote).catch((e) =>
        showNote(`They couldn’t be copied. ${errorText(e)}`)
      ),
    [showNote]
  )
  // The single selected photo, when it is in a group of similar photos.
  const single = selection.size === 1 ? [...selection][0] : null
  const groupsVersion = useGroupsVersion()
  const [grouped, setGrouped] = useState<MediaItem | null>(null)
  useEffect(() => {
    setGrouped(null)
    if (single == null) return
    let alive = true
    void window.picx
      .getMedia(single)
      .then((m) => alive && setGrouped(m && m.groupSize > 1 ? m : null))
    return () => {
      alive = false
    }
  }, [single, groupsVersion])

  // The selected videos, oldest first, when there is nothing else.
  const [joinable, setJoinable] = useState<MediaItem[]>([])
  useEffect(() => {
    setJoinable([])
    let alive = true
    void joinableOf([...selection]).then((l) => alive && setJoinable(l))
    return () => {
      alive = false
    }
  }, [selection])

  // What the bar's buttons do, to any items: shared with the right-click menu.
  const after = (p: Promise<unknown>): void =>
    void p.then(clear).catch((e) => showNote(errorText(e)))
  const act = {
    removeFromAlbum: (ids: number[]) =>
      after(window.picx.removeFromAlbum(useApp.getState().query.albumId!, ids)),
    notInCollection: (ids: number[]) =>
      after(
        window.picx.excludeFromCollection(
          useApp.getState().query.collectionId!,
          ids,
          !!useApp.getState().query.stacks
        )
      ),
    notThisPerson: (ids: number[]) =>
      after(
        window.picx.excludeFromPerson(
          useApp.getState().query.personId!,
          ids,
          !!useApp.getState().query.stacks
        )
      ),
    putBack: (ids: number[]) => {
      const q = useApp.getState().query
      after(
        q.removedFromPerson != null
          ? window.picx.putBackInPerson(q.removedFromPerson, ids)
          : window.picx.putBackInCollection(q.removedFrom!, ids)
      )
    },
    groupTogether: (ids: number[]) => after(window.picx.groupTogether(ids)),
    join: (videos: MediaItem[]) =>
      useApp.setState({ editingVideo: videos[0], joining: videos.slice(1) }),
    analyse: (ids: number[]) => void window.picx.analyze({ kind: 'ids', ids }, 'full'),
    addTo: (albumId: number, ids: number[]) =>
      void window.picx.addToAlbum(albumId, ids).catch((e) => showNote(errorText(e))),
    newAlbum: () => {
      setNewName('')
      setMenu(true)
    }
  }
  const actRef = useRef(act)
  actRef.current = act
  const editEntries = useRef<((ids: number[]) => MenuEntry[]) | null>(null)

  const edit = useCallback(
    async (id: number) => {
      const m = await window.picx.getMedia(id)
      if (m && m.kind === 'photo' && m.thumbState === 'ready') openEditor(m)
      else if (m?.kind === 'video') {
        if (await window.picx.canEditVideo()) useApp.setState({ editingVideo: m })
        else showNote('Videos can only be edited on a Mac.')
      }
    },
    [openEditor, showNote]
  )

  // A tile's right-click menu: what the bar offers for the selection.
  useEffect(() => {
    const onMenu = async (): Promise<void> => {
      const ids = [...useApp.getState().selection]
      if (!ids.length) return
      const q = useApp.getState().query
      const one = ids.length === 1
      const act = actRef.current
      const [albums, first, videos] = await Promise.all([
        window.picx.listAlbums(),
        one ? window.picx.getMedia(ids[0]) : null,
        joinableOf(ids)
      ])
      const s = (label: string, run: () => void): MenuAction => ({ label, run })
      await showMenu([
        s('Copy', () => copy(ids)),
        one ? s('Edit', () => void edit(ids[0])) : null,
        one
          ? s(
              `Show in ${FILE_MANAGER === 'file manager' ? 'file manager' : FILE_MANAGER}`,
              () => void window.picx.revealInFolder(ids[0])
            )
          : null,
        'separator',
        {
          label: 'Add to album',
          submenu: [
            ...albums.map((a) => s(a.name, () => act.addTo(a.id, ids))),
            'separator',
            s('New album…', act.newAlbum)
          ]
        },
        q.albumId != null ? s('Remove from album', () => act.removeFromAlbum(ids)) : null,
        q.collectionId != null ? s('Not in this collection', () => act.notInCollection(ids)) : null,
        q.personId != null ? s('Not this person', () => act.notThisPerson(ids)) : null,
        q.removedFrom != null || q.removedFromPerson != null
          ? s('Put back', () => act.putBack(ids))
          : null,
        'separator',
        ids.length > 1 ? s('Group together', () => act.groupTogether(ids)) : null,
        first && first.groupSize > 1
          ? s('Review group', () => useApp.getState().reviewGroupOf(first))
          : null,
        videos.length > 1 ? s('Join videos', () => act.join(videos)) : null,
        'separator',
        ...(editEntries.current?.(ids) ?? []).map((e): MenuAction => ({
          label: e.label,
          enabled: !e.disabled,
          run: e.onClick,
          submenu: e.submenu?.map((x): MenuAction => ({
            label: x.label,
            enabled: !x.disabled,
            run: x.onClick
          }))
        })),
        s('Analyse selection', () => act.analyse(ids)),
        'separator',
        s('Move to trash', () => setTrashing(ids))
      ])
    }
    const listener = (): void => void onMenu()
    window.addEventListener(TILE_MENU, listener)
    return () => window.removeEventListener(TILE_MENU, listener)
  }, [copy, edit])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        useApp.getState().viewerIndex != null ||
        useApp.getState().editing ||
        useApp.getState().editingVideo
      )
        return
      if (isCopyKey(e) && useApp.getState().selection.size) {
        e.preventDefault()
        copy([...useApp.getState().selection])
      }
      const review = reviewKeyAction(e.key)
      if (
        review &&
        useApp.getState().selection.size &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        reviewKeyAllowed({
          key: e.key,
          targetTag: (e.target as HTMLElement | null)?.tagName ?? '',
          dialogOpen: !!document.querySelector('dialog[open]')
        })
      ) {
        e.preventDefault()
        const ids = [...useApp.getState().selection]
        void ('stars' in review ? rateItems(ids, review.stars) : flagItems(ids, review.flag)).then(
          showNote,
          (err) => showNote(errorText(err))
        )
        return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && useApp.getState().selection.size) {
        e.preventDefault()
        setTrashing([...useApp.getState().selection])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [copy, showNote])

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
                <input
                  autoFocus
                  placeholder="Album name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                {error && <div className="error">{error}</div>}
              </form>
            )}
          </div>
        )}
      </div>
      {albumId != null && (
        <button onClick={() => act.removeFromAlbum(ids)}>Remove from album</button>
      )}
      {collectionId != null && (
        <button
          title="Take out of this collection; the photos stay in your library"
          onClick={() => act.notInCollection(ids)}
        >
          Not in this collection
        </button>
      )}
      {personId != null && (
        <button
          title="Take out of this person’s photos; the photos stay in your library"
          onClick={() => act.notThisPerson(ids)}
        >
          Not this person
        </button>
      )}
      {(removedFrom != null || removedFromPerson != null) && (
        <button onClick={() => act.putBack(ids)}>Put back</button>
      )}
      {ids.length > 1 && (
        <button
          onClick={() => act.groupTogether(ids)}
          title="Put the selected photos in one similar group"
        >
          Group together
        </button>
      )}
      {grouped && (
        <button
          onClick={() => useApp.getState().reviewGroupOf(grouped)}
          title="Review this photo’s group of similar photos"
        >
          Review group
        </button>
      )}
      {joinable.length > 1 && (
        <button title="Make one video of these" onClick={() => act.join(joinable)}>
          Join videos
        </button>
      )}
      {ids.length === 1 && (
        <button data-testid="edit-selection" onClick={() => void edit(ids[0])}>
          Edit
        </button>
      )}
      <button
        onClick={() => copy(ids)}
        title={`Copy, to paste as files in ${FILE_MANAGER === 'file manager' ? 'your file manager' : FILE_MANAGER} or another app (${navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl+'}C)`}
      >
        Copy
      </button>
      <EditActions
        ids={ids}
        note={showNote}
        entries={editEntries}
        extra={[{ label: 'Analyse selection', onClick: () => act.analyse(ids) }]}
      />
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

/** The items, oldest first, when they are 2 to 50 videos and this computer can join them; otherwise none. */
async function joinableOf(ids: number[]): Promise<MediaItem[]> {
  if (ids.length < 2 || ids.length > 50 || !(await window.picx.canEditVideo())) return []
  const list = await Promise.all(ids.map((id) => window.picx.getMedia(id)))
  return list.every((m) => m?.kind === 'video')
    ? (list as MediaItem[]).sort((a, b) => a.takenAt - b.takenAt)
    : []
}
