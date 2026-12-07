import { create } from 'zustand'
import type { MediaItem, MediaQuery } from '@shared/types'

export type View = 'library' | 'folders' | 'albums' | 'similar' | 'trash' | 'settings'

export interface AppState {
  view: View
  query: MediaQuery
  title: string
  selection: Set<number>
  viewerIndex: number | null
  /** Group opened in the Similar view. */
  openGroupId: number | null
  /** Similar view shows all groups (true) or only those needing review (false). */
  similarAll: boolean
  /** Photo open in the editor. */
  editing: MediaItem | null
  /** The most recent save from the editor, so frozen lists (viewer) can show it at once. */
  lastEdit: { id: number; version: number } | null
  openEditor(item: MediaItem): void
  closeEditor(saved?: { id: number; version: number }): void
  setView(view: View): void
  /** Open a group in the Similar view; `showAll` when coming from outside the review queue. */
  openGroup(id: number | null, showAll?: boolean): void
  setSimilarAll(all: boolean): void
  /** Show the library grid with a scoped query (folder, album …) and a title. */
  showGrid(query: Partial<MediaQuery>, title: string, view?: View): void
  setQuery(patch: Partial<MediaQuery>): void
  select(ids: number[], mode: 'replace' | 'toggle' | 'add'): void
  clearSelection(): void
  openViewer(index: number): void
  closeViewer(): void
  /** Item to select and scroll to once the grid has loaded (after "Show folder"). */
  focusId: number | null
  /** Open the Folders screen on an item's directory, with the item selected. */
  showFolderOf(id: number): Promise<void>
}

export const BASE_QUERY: MediaQuery = { sort: 'taken_desc', stacks: true }

/** A directory of a library folder in the grid: every item, no stacking, so the counts match the folder tree. */
export const folderQuery = (folderId: number, dirPath: string, recursive = false): MediaQuery => ({
  sort: 'taken_desc',
  stacks: false,
  folderId,
  dirPath,
  recursive
})

export const useApp = create<AppState>((set) => ({
  view: 'library',
  query: BASE_QUERY,
  title: 'Library',
  selection: new Set(),
  viewerIndex: null,
  openGroupId: null,
  similarAll: false,
  editing: null,
  openEditor: (item) => set({ editing: item }),
  lastEdit: null,
  closeEditor: (saved) => set(saved ? { editing: null, lastEdit: saved } : { editing: null }),
  setView: (view) => set({ view, query: BASE_QUERY, title: 'Library', selection: new Set(), viewerIndex: null }),
  openGroup: (id, showAll) =>
    set((st) => ({ view: 'similar', openGroupId: id, viewerIndex: null, similarAll: showAll ?? st.similarAll })),
  setSimilarAll: (all) => set({ similarAll: all, openGroupId: null }),
  showGrid: (query, title, view = 'library') => set({ view, query: { ...BASE_QUERY, ...query }, title, selection: new Set() }),
  // Changing the query clears the selection so actions never hit items the user can no longer see.
  setQuery: (patch) => set((s) => ({ query: { ...s.query, ...patch }, selection: new Set() })),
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
  openViewer: (index) => set({ viewerIndex: index }),
  closeViewer: () => set({ viewerIndex: null }),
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
  if (msg.includes('PICX_ALBUM_EXISTS')) return 'An album with that name already exists.'
  if (msg.includes('PICX_NOT_A_FOLDER')) return 'That isn’t a folder. Drop or choose a folder that contains your photos.'
  const exp = msg.match(/PICX_EXPORT_FAILED: ([^\n]*)/)
  if (exp) return `The photo couldn’t be exported. ${exp[1]}`
  if (msg.includes('PICX_NOT_FOUND')) return 'That item is no longer in the library.'
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
