import { useEffect, useMemo, useRef, useState } from 'react'
import type { Folder } from '@shared/types'
import { FILE_MANAGER } from '../lib/fileManager'
import { buildDirTree, dirLabel, opensRecursive, type DirNode } from '../lib/dirTree'
import { useFolders, useLibraryData } from '../lib/hooks'
import { errorText, folderQuery, useApp } from '../store'
import { Confirm } from './Confirm'
import { LibraryView } from './LibraryView'

/** Folders screen: a tree of the library's folders and subfolders on the left, the chosen folder's photos on the right. */
export function FoldersView(): React.JSX.Element {
  const [folders, reloadFolders] = useFolders()
  const query = useApp((s) => s.query)
  const showGrid = useApp((s) => s.showGrid)
  const setQuery = useApp((s) => s.setQuery)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Folder | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const [trees] = useLibraryData<{ folder: Folder; root: DirNode }[]>(
    async () => {
      const fs = await window.picx.listFolders()
      return Promise.all(fs.map(async (folder) => ({ folder, root: buildDirTree(folder.path, await window.picx.listDirs(folder.id)) })))
    },
    [folders?.length],
    []
  )

  const selected = query.folderId != null ? query.dirPath ?? null : null

  // Open every folder above the selected one (e.g. after "Show folder"), and the library folders themselves.
  const seenRoots = useRef(new Set<string>())
  const revealed = useRef<string | null>(null)
  useEffect(() => {
    setExpanded((prev) => {
      const next = new Set(prev)
      for (const t of trees)
        if (!seenRoots.current.has(t.root.path)) {
          seenRoots.current.add(t.root.path)
          next.add(t.root.path)
        }
      // Reveal the selected folder once per selection; the user can collapse it again (it stays collapsed during scans).
      if (selected && revealed.current !== selected && trees.length) {
        revealed.current = selected
        const walk = (n: DirNode): boolean => {
          if (n.path === selected) return true
          if (n.children.some(walk)) {
            next.add(n.path)
            return true
          }
          return false
        }
        for (const t of trees) walk(t.root)
      }
      return next.size === prev.size ? prev : next
    })
  }, [trees, selected])

  const add = async (): Promise<void> => {
    setError(null)
    try {
      await window.picx.addFolder()
      reloadFolders()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const open = (folder: Folder, node: DirNode): void => {
    setExpanded((prev) => (prev.has(node.path) ? prev : new Set(prev).add(node.path)))
    showGrid(folderQuery(folder.id, node.path, opensRecursive(node)), dirLabel(node.path), 'folders')
  }

  const openInFileManager = async (folderId: number, path: string): Promise<void> => {
    setError(null)
    try {
      await window.picx.openFolder(folderId, path)
    } catch (e) {
      setError(errorText(e).includes('no longer') ? 'That folder can’t be found on disk.' : errorText(e))
    }
  }

  const toggle = (path: string): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  const renderNode = (folder: Folder, n: DirNode, depth: number, isRoot: boolean): React.JSX.Element => {
    const isOpen = expanded.has(n.path)
    return (
      <div key={n.path}>
        <div
          className={`dir-node ${selected === n.path ? 'selected' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          data-testid="dir-node"
          title={dirLabel(n.path)}
        >
          <button className="ghost dir-twist" onClick={() => toggle(n.path)} disabled={!n.children.length} aria-label={isOpen ? 'Collapse' : 'Expand'}>
            {n.children.length ? (isOpen ? '▾' : '▸') : ''}
          </button>
          <span className="dir-name" onClick={() => open(folder, n)}>
            {isRoot ? dirLabel(n.path) : n.name}
          </span>
          <span className="dir-count" title={n.children.length ? `${n.count.toLocaleString()} in this folder` : undefined}>
            {n.total.toLocaleString()}
          </span>
          {isRoot && !folder.online && <span className="badge off">Offline</span>}
          <button
            className="ghost dir-action"
            aria-label={`Open in ${FILE_MANAGER}`}
            title={`Open in ${FILE_MANAGER}`}
            onClick={() => void openInFileManager(folder.id, n.path)}
          >
            ↗
          </button>
          {isRoot && (
            <button className="ghost danger dir-remove" onClick={() => setRemoving(folder)} title="Remove from library">
              Remove from library
            </button>
          )}
        </div>
        {isOpen && n.children.map((c) => renderNode(folder, c, depth + 1, false))}
      </div>
    )
  }

  const subfolders = useMemo(() => {
    for (const t of trees) {
      const find = (n: DirNode): DirNode | null => (n.path === selected ? n : n.children.map(find).find(Boolean) ?? null)
      const hit = find(t.root)
      if (hit) return hit.children.length > 0
    }
    return false
  }, [trees, selected])

  return (
    <div className="folders-screen">
      <aside className="dir-pane">
        <div className="dir-head">
          <h1>Folders</h1>
          <div className="spacer" />
          <button className="primary" onClick={add}>
            Add folder
          </button>
        </div>
        {error && <div className="error" style={{ padding: '0 12px' }}>{error}</div>}
        <div className="dir-tree">
          {folders?.length === 0 && <div className="empty">No folders yet.</div>}
          {trees.map((t) => renderNode(t.folder, t.root, 0, true))}
        </div>
      </aside>
      {selected ? (
        <LibraryView
          key={`${query.folderId}:${selected}`}
          toolbarStart={
            <>
              {subfolders && (
                <label className="check">
                  <input type="checkbox" checked={!!query.recursive} onChange={(e) => setQuery({ recursive: e.target.checked })} />
                  Include subfolders
                </label>
              )}
              <button className="ghost" onClick={() => query.folderId != null && void openInFileManager(query.folderId, selected)}>
                Open in {FILE_MANAGER}
              </button>
            </>
          }
        />
      ) : (
        <div className="main">
          <div className="empty">Choose a folder to see its photos.</div>
        </div>
      )}
      {removing && (
        <Confirm
          title="Remove this folder from the library?"
          confirmLabel="Remove"
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            await window.picx.removeFolder(removing.id)
            if (query.folderId === removing.id) showGrid({}, 'Folders', 'folders')
            setRemoving(null)
            reloadFolders()
          }}
        >
          <p>
            {removing.path}
            <br />
            Files on disk are not touched.
          </p>
        </Confirm>
      )}
    </div>
  )
}
