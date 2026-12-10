/** One emoji: the character, its Unicode short name, its group. */
export interface EmojiEntry {
  e: string
  n: string
  g: string
}

export const EMOJI_GROUPS = [
  'Smileys',
  'People',
  'Animals',
  'Food',
  'Travel',
  'Activities',
  'Objects',
  'Symbols',
  'Flags'
]

/**
 * Emoji whose name has every word of the query at the start of one of its words. Best first: the name itself, then
 * names that start with the query, then the rest, each in the list's order.
 */
export function searchEmoji(list: EmojiEntry[], query: string): EmojiEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const words = q.split(/\s+/)
  const rank = (x: EmojiEntry): number => {
    const name = x.n.toLowerCase()
    const parts = name.split(/[\s:,-]+/)
    if (!words.every((w) => parts.some((p) => p.startsWith(w)))) return -1
    return name === q ? 0 : name.startsWith(q) ? 1 : 2
  }
  return list
    .map((x, i) => ({ x, i, r: rank(x) }))
    .filter((a) => a.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((a) => a.x)
}
