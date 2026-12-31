import type { SortOrder } from '@shared/types'
import { SORT_LABELS } from '../lib/sortPref'
import { useApp } from '../store'

/** The order of the photos in the grid. */
export function SortMenu(): React.JSX.Element {
  const sort = useApp((s) => s.query.sort)
  const inAlbum = useApp((s) => s.query.albumId != null)
  const setSort = useApp((s) => s.setSort)
  return (
    <label className="check">
      Sort
      <select data-testid="sort" value={sort} onChange={(e) => setSort(e.target.value as SortOrder)}>
        {SORT_LABELS.filter(([v]) => inAlbum || v !== 'album').map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}
