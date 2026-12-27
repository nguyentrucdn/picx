import type { Flag } from '@shared/types'

const items = (n: number): string => `${n} ${n === 1 ? 'item' : 'items'}`
const FLAG_NAME: Record<Flag, string> = { pick: 'Pick', reject: 'Reject', none: 'No flag' }

/** Rate these photos and videos; returns what to tell the user. */
export async function rateItems(ids: number[], stars: number): Promise<string> {
  await window.picx.setRating(ids, stars)
  return `${items(ids.length)} rated ${stars === 0 ? 'no stars' : `${stars} ${stars === 1 ? 'star' : 'stars'}`}`
}

/** Flag these photos and videos; returns what to tell the user. */
export async function flagItems(ids: number[], flag: Flag): Promise<string> {
  await window.picx.setFlag(ids, flag)
  return flag === 'none'
    ? `${items(ids.length)} unflagged`
    : `${items(ids.length)} flagged ${FLAG_NAME[flag]}`
}

/** The rating or flag a review key stands for (the viewer's keys), or null. */
export function reviewKeyAction(key: string): { stars: number } | { flag: Flag } | null {
  const k = key.toLowerCase()
  if (/^[0-5]$/.test(k)) return { stars: Number(k) }
  if (k === 'p') return { flag: 'pick' }
  if (k === 'x') return { flag: 'reject' }
  if (k === 'u') return { flag: 'none' }
  return null
}
