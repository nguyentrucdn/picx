/** Directory tree of one library folder, built from the directories that hold items. */
export interface DirNode {
  name: string
  /** Ends with the path separator. */
  path: string
  /** Items directly in this directory. */
  count: number
  /** Items in this directory and everything below it. */
  total: number
  children: DirNode[]
}

const sepOf = (p: string): string => (p.includes('\\') && !p.includes('/') ? '\\' : '/')

/** A directory path without its trailing separator, for titles. */
export const dirLabel = (dir: string): string => (dir.length > 1 ? dir.slice(0, -1) : dir)

export function buildDirTree(rootPath: string, dirs: { path: string; count: number }[]): DirNode {
  const sep = sepOf(rootPath)
  const rootDir = rootPath.endsWith(sep) ? rootPath : rootPath + sep
  const trimmed = rootDir.slice(0, -1)
  const root: DirNode = { name: trimmed.slice(trimmed.lastIndexOf(sep) + 1) || rootDir, path: rootDir, count: 0, total: 0, children: [] }
  const byPath = new Map<string, DirNode>([[rootDir, root]])
  const nodeFor = (path: string): DirNode => {
    const found = byPath.get(path)
    if (found) return found
    const inner = path.slice(0, -1)
    const cut = inner.lastIndexOf(sep)
    const parent = nodeFor(inner.slice(0, cut + 1))
    const node: DirNode = { name: inner.slice(cut + 1), path, count: 0, total: 0, children: [] }
    parent.children.push(node)
    byPath.set(path, node)
    return node
  }
  for (const d of dirs) if (d.path.startsWith(rootDir)) nodeFor(d.path).count += d.count
  const finish = (n: DirNode): number => {
    n.children.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
    n.total = n.count + n.children.reduce((s, c) => s + finish(c), 0)
    return n.total
  }
  finish(root)
  return root
}

/** A folder with no photos of its own (e.g. a year holding months) opens with its subfolders included. */
export const opensRecursive = (n: DirNode): boolean => n.count === 0 && n.total > 0
