import { useEffect } from 'react'
import { AlbumsView } from './components/AlbumsView'
import { CollectionGrid, CollectionsView } from './components/CollectionsView'
import { FoldersView } from './components/FoldersView'
import { LibraryView } from './components/LibraryView'
import { Onboarding } from './components/Onboarding'
import { SettingsView } from './components/SettingsView'
import { Sidebar } from './components/Sidebar'
import { UpdateBanner } from './components/UpdateBanner'
import { Editor } from './editor/Editor'
import { VideoEditor } from './editor/VideoEditor'
import { SimilarView } from './components/SimilarView'
import { TrashLogView } from './components/TrashLogView'
import { StatusBar } from './components/StatusBar'
import { PhoneView } from './components/PhoneView'
import { SyncView } from './components/SyncView'
import { ClipboardView } from './components/ClipboardView'
import { useFolders } from './lib/hooks'
import { useSyncRendering } from './lib/syncRendering'
import { useApp } from './store'

function App(): React.JSX.Element {
  const [folders, reload] = useFolders()
  useSyncRendering()
  const view = useApp((s) => s.view)
  const editing = useApp((s) => s.editing)
  const editingClip = useApp((s) => s.editingClip)
  const editingVideo = useApp((s) => s.editingVideo)
  const joining = useApp((s) => s.joining)
  const query = useApp((s) => s.query)
  const thumbSize = useApp((s) => s.thumbSize)
  const setView = useApp((s) => s.setView)

  // A photo of the library was opened from outside picx (before this window was ready, or now).
  useEffect(() => {
    const take = (): void => void window.picx.takeShowMedia().then((id) => (id == null ? undefined : useApp.getState().showMedia(id)))
    take()
    return window.picx.onShowMedia(take)
  }, [])

  let content: React.JSX.Element
  if (view === 'phone') content = <PhoneView onLibraryChanged={reload} />
  else if (view === 'sync') content = <SyncView />
  else if (view === 'clipboard') content = <ClipboardView />
  else if (folders === null) content = <div className="main" />
  else if (folders.length === 0) content = <div className="main"><Onboarding onAdded={reload} /></div>
  else if (view === 'folders')
    content = <FoldersView />
  else if (view === 'albums')
    content = query.albumId != null ? <LibraryView onBack={() => setView('albums')} /> : <AlbumsView />
  else if (view === 'collections')
    content = query.collectionId != null || query.removedFrom != null || query.personId != null || query.removedFromPerson != null ? <CollectionGrid /> : <CollectionsView />
  else if (view === 'library') content = <LibraryView />
  else if (view === 'similar') content = <SimilarView />
  else if (view === 'settings') content = <SettingsView />
  else content = <TrashLogView />

  return (
    <div className="app" style={{ '--thumb': `${thumbSize}px` } as React.CSSProperties}>
      <Sidebar />
      {content}
      <StatusBar />
      <UpdateBanner />
      {editingVideo && <VideoEditor key={editingVideo.id} item={editingVideo} joining={joining} />}
      {editing && <Editor key={editing.id} item={editing} />}
      {editingClip && !editing && <Editor key={editingClip.id} clip={editingClip} />}
    </div>
  )
}

export default App
