import type { PhoneSyncState } from '@shared/types'

export const items = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'item' : 'items'}`

/** One short line for the sidebar. */
export function syncLine(s: PhoneSyncState): string {
  if (s.error) return 'Not connected'
  if (!s.folders.length) return 'Choose folders'
  if (s.waiting) return `${items(s.waiting)} waiting`
  return s.lastSync ? 'Up to date' : 'Nothing waiting'
}
