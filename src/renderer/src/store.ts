import { create } from 'zustand'
import type { ClipItem, MediaItem, MediaQuery, SortOrder } from '@shared/types'
import { loadGroupSimilar, saveGroupSimilar } from './lib/groupPref'
import { loadSort, saveSort } from './lib/sortPref'
import { loadThumbSize, saveThumbSize } from './lib/thumbPref'

export type View = 'library' | 'folders' | 'albums' | 'collections' | 'similar' | 'clipboard' | 'trash' | 'settings' | 'phone' | 'sync'

export interface AppState {
  view: View
  query: MediaQuery
  title: string
  selection: Set<number>
  viewerIndex: number | null
  /** The photo the viewer must show first, when its file was opened from outside picx; `seq` is new each time. */
  viewerTarget: { id: number; seq: number } | null
  /** Show a photo in the viewer, over its folder. */
  showMedia(id: number): Promise<void>
  /** Group opened in the Similar view. */
  openGroupId: number | null
  /** Similar view shows all groups (true) or only those needing review (false). */
  similarAll: boolean
  /** Photo open in the editor. */
  editing: MediaItem | null
  /** A picture of the Clipboard page being edited (it stays out of the library). */
  editingClip: ClipItem | null
  /** The most recent save from the editor, so frozen lists (viewer) can show it at once. */
  lastEdit: { id: number; version: number } | null
  openEditor(item: MediaItem): void
  /** Video open in the video editor. */
  editingVideo: MediaItem | null
  /** Videos to put after it. */
  joining: MediaItem[]
  closeEditor(saved?: { id: number; version: number }): void
  setView(view: View): void
  /** Phone shown on the phone screen. */
  phoneId: number | null
  showPhone(id: number): void
  /** Open a group in the Similar view; `showAll` when coming from outside the review queue. */
  openGroup(id: number | null, showAll?: boolean): void
  setSimilarAll(all: boolean): void
  /** Where a group was opened from (Library, folder, album), to go back to; null when reached through the sidebar. */
  reviewFrom: { view: View; query: MediaQuery; title: string; itemId: number } | null
  /** Review the group a photo belongs to, remembering where the user was. */
  reviewGroupOf(item: { id: number; groupId: number | null }): void
  /** Back from a group to where it was opened. */
  backFromReview(): void
  /** Show the library grid with a scoped query (folder, album …) and a title. */
  showGrid(query: Partial<MediaQuery>, title: string, view?: View): void
  setQuery(patch: Partial<MediaQuery>): void
  /** Add content-search results to the current search (the selection survives unless they replace others). */
  setSearch(token: number | undefined): void
  /** Show one photo per group of similar photos (the best pick), or every photo. */
  setGroupSimilar(on: boolean): void
  /** Order the grid; remembered, for albums apart from everything else. */
  setSort(sort: SortOrder): void
  /** Thumbnail size in every grid. */
  thumbSize: number
  setThumbSize(n: number): void
  select(ids: number[], mode: 'replace' | 'toggle' | 'add'): void
  clearSelection(): void
  openViewer(index: number): void
  closeViewer(): void
  /** Item to select and scroll to once the grid has loaded (after "Show folder"). */
  focusId: number | null
  /** Open the Folders screen on an item's directory, with the item selected. */
  showFolderOf(id: number): Promise<void>
}

/** The Library and album grids: one photo per group of similar photos, or every photo, as the user last chose. */
const baseQuery = (): MediaQuery => ({ sort: loadSort(), stacks: loadGroupSimilar() })

/** A directory of a library folder in the grid: every item, no stacking, so the counts match the folder tree. */
export const folderQuery = (folderId: number, dirPath: string, recursive = false): MediaQuery => ({
  sort: loadSort(),
  stacks: false,
  folderId,
  dirPath,
  recursive
})

export const useApp = create<AppState>((set) => ({
  view: 'library',
  query: baseQuery(),
  title: 'Library',
  selection: new Set(),
  viewerIndex: null,
  viewerTarget: null,
  openGroupId: null,
  similarAll: false,
  editing: null,
  editingClip: null,
  editingVideo: null,
  joining: [],
  openEditor: (item) => set({ editing: item }),
  lastEdit: null,
  closeEditor: (saved) => set(saved ? { editing: null, lastEdit: saved } : { editing: null }),
  setView: (view) => set({ view, query: baseQuery(), title: 'Library', selection: new Set(), viewerIndex: null, reviewFrom: null }),
  openGroup: (id, showAll) =>
    set((st) => ({ view: 'similar', openGroupId: id, viewerIndex: null, similarAll: showAll ?? st.similarAll })),
  setSimilarAll: (all) => set({ similarAll: all, openGroupId: null }),
  reviewFrom: null,
  reviewGroupOf: (item) =>
    set((s) =>
      item.groupId == null
        ? s
        : {
            view: 'similar',
            openGroupId: item.groupId,
            similarAll: true,
            viewerIndex: null,
            selection: new Set(),
            reviewFrom: { view: s.view, query: s.query, title: s.title, itemId: item.id }
          }
    ),
  backFromReview: () =>
    set((s) =>
      s.reviewFrom
        ? { view: s.reviewFrom.view, query: s.reviewFrom.query, title: s.reviewFrom.title, focusId: s.reviewFrom.itemId, reviewFrom: null }
        : s
    ),
  phoneId: null,
  showPhone: (id) => set({ view: 'phone', phoneId: id, viewerIndex: null, reviewFrom: null }),
  showGrid: (query, title, view = 'library') => set({ view, query: { ...baseQuery(), sort: loadSort(query.albumId != null), ...query }, title, selection: new Set() }),
  // Changing the query clears the selection so actions never hit items the user can no longer see.
  // New words make the old words' content results meaningless.
  setQuery: (patch) => set((s) => ({ query: { ...s.query, ...('text' in patch ? { search: undefined } : {}), ...patch }, selection: new Set() })),
  // First results only add photos below; later ones can take photos off the screen, and the selection with them.
  setSearch: (token) => set((s) => ({ query: { ...s.query, search: token }, selection: s.query.search == null ? s.selection : new Set() })),
  thumbSize: loadThumbSize(),
  setThumbSize: (n) => {
    saveThumbSize(n)
    set({ thumbSize: n })
  },
  setGroupSimilar: (on) => {
    saveGroupSimilar(on)
    set((s) => ({ query: { ...s.query, stacks: on }, selection: new Set() }))
  },
  setSort: (sort) =>
    set((s) => {
      saveSort(sort, s.query.albumId != null)
      return { query: { ...s.query, sort }, selection: new Set() }
    }),
  select: (ids, mode) =>
    set((s) => {
      if (mode === 'replace') return { selection: new Set(ids) }
      const next = new Set(s.selection)
      for (const id of ids) {
        if (mode === 'toggle' && next.has(id)) next.delete(id)
        else next.add(id)
      }
      return { selection: next }
    }),
  clearSelection: () => set({ selection: new Set() }),
  openViewer: (index) => set({ viewerIndex: index, viewerTarget: null }),
  closeViewer: () => set({ viewerIndex: null, viewerTarget: null }),
  showMedia: async (id) => {
    const loc = await window.picx.locateMedia(id)
    if (!loc) return
    const query = folderQuery(loc.folderId, loc.dir)
    const at = await window.picx.mediaPosition(query, id)
    set((s) => ({
      view: 'folders',
      query,
      title: loc.dir.length > 1 ? loc.dir.slice(0, -1) : loc.dir,
      selection: new Set(),
      reviewFrom: null,
      focusId: null,
      viewerIndex: Math.max(0, at),
      viewerTarget: { id, seq: (s.viewerTarget?.seq ?? 0) + 1 }
    }))
  },
  focusId: null,
  showFolderOf: async (id) => {
    const loc = await window.picx.locateMedia(id)
    if (!loc) return
    set({
      view: 'folders',
      query: folderQuery(loc.folderId, loc.dir),
      title: loc.dir.length > 1 ? loc.dir.slice(0, -1) : loc.dir,
      selection: new Set([id]),
      viewerIndex: null,
      focusId: id
    })
  }
}))

/** Turn IPC error messages into user-facing text. */
export function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (msg.includes('PICX_ALREADY_INCLUDED')) return 'This folder is already in your library.'
  if (msg.includes('PICX_COLLECTION_EXISTS')) return 'You already have a collection for those words.'
  if (msg.includes('PICX_ALBUM_EXISTS')) return 'An album with that name already exists.'
  if (msg.includes('PICX_NOT_A_FOLDER')) return 'That isn’t a folder. Drop or choose a folder that contains your photos.'
  const exp = msg.match(/PICX_EXPORT_FAILED: ([^\n]*)/)
  if (exp) return `The photo couldn’t be exported. ${exp[1]}`
  if (msg.includes('PICX_NOT_FOUND')) return 'That item is no longer in the library.'
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
