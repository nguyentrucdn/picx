import { describe, expect, test } from 'vitest'
import { buildDirTree, dirLabel } from '../../src/renderer/src/lib/dirTree'

describe('buildDirTree', () => {
  test('nests directories under the library folder, adding empty in-between ones, with direct and total counts', () => {
    const root = buildDirTree('/lib', [
      { path: '/lib/', count: 1 },
      { path: '/lib/trip/day2/', count: 2 },
      { path: '/lib/trip/', count: 1 },
      { path: '/lib/x/y/z/', count: 4 }
    ])
    expect(root).toMatchObject({ name: 'lib', path: '/lib/', count: 1, total: 8 })
    expect(root.children.map((c) => [c.name, c.count, c.total])).toEqual([['trip', 1, 3], ['x', 0, 4]])
    expect(root.children[0].children[0]).toMatchObject({ name: 'day2', path: '/lib/trip/day2/', count: 2, total: 2 })
    expect(root.children[1].children[0]).toMatchObject({ name: 'y', path: '/lib/x/y/', count: 0, total: 4 })
  })

  test('children sorted by name, case-insensitive and numeric', () => {
    const root = buildDirTree('/l', [{ path: '/l/b/', count: 1 }, { path: '/l/A/', count: 1 }, { path: '/l/day10/', count: 1 }, { path: '/l/day2/', count: 1 }])
    expect(root.children.map((c) => c.name)).toEqual(['A', 'b', 'day2', 'day10'])
  })

  test('Windows paths', () => {
    const root = buildDirTree('C:\\P', [{ path: 'C:\\P\\T\\', count: 2 }])
    expect(root.path).toBe('C:\\P\\')
    expect(root.children[0]).toMatchObject({ name: 'T', path: 'C:\\P\\T\\', total: 2 })
    expect(dirLabel('C:\\P\\T\\')).toBe('C:\\P\\T')
  })

  test('a library folder with no items yet', () => {
    expect(buildDirTree('/e', [])).toMatchObject({ name: 'e', count: 0, total: 0, children: [] })
  })
})

describe('opening a folder', () => {
  test('a folder with no photos of its own opens with its subfolders included', async () => {
    const { opensRecursive } = await import('../../src/renderer/src/lib/dirTree')
    const root = buildDirTree('/lib', [{ path: '/lib/2024/05/', count: 3 }, { path: '/lib/2023/', count: 1 }])
    expect(opensRecursive(root)).toBe(true) // only subfolders
    expect(opensRecursive(root.children[1])).toBe(true) // 2024: only 05/
    expect(opensRecursive(root.children[1].children[0])).toBe(false) // 05: its own photos
    expect(opensRecursive(root.children[0])).toBe(false)
  })

  test('folder grids never stack similar photos, so they match the tree counts', async () => {
    const { folderQuery } = await import('../../src/renderer/src/store')
    expect(folderQuery(1, '/a/').stacks).toBe(false)
  })
})
