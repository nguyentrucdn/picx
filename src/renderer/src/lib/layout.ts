import type { TimelineBucket } from '@shared/types'

export type Row =
  | { type: 'header'; key: string; label: string }
  | { type: 'cells'; startIndex: number; count: number }

export function monthLabel(key: string, locale = 'en-US'): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key)
  if (!m) return key
  return new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleString(locale, { month: 'long', year: 'numeric' })
}

/** Lay out timeline buckets as header rows and rows of `columns` cells, in query order; a bucket without a key has no header. */
export function buildRows(buckets: TimelineBucket[], columns: number, headers = true, locale = 'en-US'): Row[] {
  const cols = Math.max(1, Math.floor(columns))
  const rows: Row[] = []
  let index = 0
  for (const b of buckets) {
    if (headers && b.key) rows.push({ type: 'header', key: b.key, label: b.label ?? monthLabel(b.key, locale) })
    for (let i = 0; i < b.count; i += cols) {
      rows.push({ type: 'cells', startIndex: index + i, count: Math.min(cols, b.count - i) })
    }
    index += b.count
  }
  return rows
}

export function rowIndexOfItem(rows: Row[], itemIndex: number): number {
  let lo = 0
  let hi = rows.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const r = rows[mid]
    if (r.type === 'header') {
      // headers sit before their cells; compare using the next cells row
      const next = rows[mid + 1]
      if (next && next.type === 'cells' && itemIndex < next.startIndex) hi = mid - 1
      else lo = mid + 1
      continue
    }
    if (itemIndex < r.startIndex) hi = mid - 1
    else if (itemIndex >= r.startIndex + r.count) lo = mid + 1
    else return mid
  }
  return -1
}

/** Distance from the top of the grid to the row holding an item, or −1. */
export function offsetOfItem(rows: Row[], itemIndex: number, cellH: number, headerH: number): number {
  const at = rowIndexOfItem(rows, itemIndex)
  if (at < 0) return -1
  let y = 0
  for (let i = 0; i < at; i++) y += rows[i].type === 'header' ? headerH : cellH
  return y
}
