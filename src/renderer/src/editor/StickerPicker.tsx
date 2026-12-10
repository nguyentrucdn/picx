import { useMemo, useState } from 'react'
import EMOJI from './emoji.json'
import { drawable } from './emojiSupport'
import { EMOJI_GROUPS, searchEmoji, type EmojiEntry } from './emojiData'

const RECENT_KEY = 'picx.recentStickers'
const MAX_RECENT = 16

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v)
      ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT)
      : []
  } catch {
    return []
  }
}

/** Every emoji, plus any a test slipped in (to check that ones no font can draw are left out). */
function allEmoji(): EmojiEntry[] {
  const extra = (window as unknown as { picxTestEmoji?: EmojiEntry[] }).picxTestEmoji
  return Array.isArray(extra) ? [...extra, ...EMOJI] : EMOJI
}

/** The Stickers section: search by name, recently used, and every emoji by group. Only emoji this computer can draw. */
export function StickerPicker(props: { onPick(e: string): void }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState(EMOJI_GROUPS[0])
  const [recent, setRecent] = useState(readRecent)
  const list = useMemo(() => allEmoji(), [])
  const byChar = useMemo(() => new Map(list.map((x) => [x.e, x])), [list])
  const shown = useMemo(
    () =>
      (query.trim() ? searchEmoji(list, query) : list.filter((x) => x.g === group)).filter((x) =>
        drawable(x.e)
      ),
    [list, query, group]
  )
  const recents = recent
    .map((e) => byChar.get(e))
    .filter((x): x is EmojiEntry => !!x && drawable(x.e))
  const pick = (e: string): void => {
    const next = [e, ...recent.filter((r) => r !== e)].slice(0, MAX_RECENT)
    setRecent(next)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
    props.onPick(e)
  }
  const grid = (items: EmojiEntry[], testId?: string): React.JSX.Element => (
    <div className="sticker-grid" data-testid={testId}>
      {items.map((x) => (
        <button key={x.e} aria-label={x.n} title={x.n} onClick={() => pick(x.e)}>
          {x.e}
        </button>
      ))}
    </div>
  )
  return (
    <div className="sticker-picker">
      <input
        type="search"
        className="sticker-search"
        aria-label="Search stickers"
        placeholder="Search stickers"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!query.trim() && recents.length > 0 && (
        <>
          <div className="muted sticker-label">Recent</div>
          {grid(recents, 'recent-stickers')}
        </>
      )}
      {!query.trim() && (
        <div className="sticker-groups">
          {EMOJI_GROUPS.map((g) => (
            <button
              key={g}
              className={`ghost small ${g === group ? 'on' : ''}`}
              aria-pressed={g === group}
              onClick={() => setGroup(g)}
            >
              {g}
            </button>
          ))}
        </div>
      )}
      {shown.length ? grid(shown) : <p className="muted">No stickers found</p>}
    </div>
  )
}
