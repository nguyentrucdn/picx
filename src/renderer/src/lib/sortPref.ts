import type { SortOrder } from '@shared/types'

/** The Sort menu, in order. */
export const SORT_LABELS: [SortOrder, string][] = [
  ['album', 'Album order'],
  ['taken_desc', 'Newest first'],
  ['taken_asc', 'Oldest first'],
  ['added_desc', 'Recently added'],
  ['added_asc', 'First added'],
  ['name_asc', 'Name A–Z'],
  ['name_desc', 'Name Z–A'],
  ['size_desc', 'Largest file'],
  ['size_asc', 'Smallest file'],
  ['rating_desc', 'Highest rated'],
  ['rating_asc', 'Lowest rated']
]

/** A saved order; the default (an album's own order, else newest first) when there is none or it makes no sense here. */
export function parseSort(raw: unknown, inAlbum: boolean): SortOrder {
  const known = SORT_LABELS.find(([v]) => v === raw)?.[0]
  return known && (inAlbum || known !== 'album') ? known : inAlbum ? 'album' : 'taken_desc'
}

// Remembered on this computer; albums apart, so sorting the library leaves their own order alone.
const key = (inAlbum: boolean): string => (inAlbum ? 'picx.albumSort' : 'picx.sort')
// The store reads this as it loads, also in unit tests, where there is no localStorage.
const storage = (): Storage | undefined => (typeof window === 'undefined' ? undefined : window.localStorage)

export const loadSort = (inAlbum = false): SortOrder => parseSort(storage()?.getItem(key(inAlbum)), inAlbum)
export const saveSort = (sort: SortOrder, inAlbum: boolean): void => storage()?.setItem(key(inAlbum), sort)
