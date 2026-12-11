import { useEffect, useState } from 'react'
import { useApp } from '../store'
import { useGroupsVersion } from './analysis'

const MIN_CHARS = 3

/**
 * Looks for photos that fit the words being searched and adds them to the grid's query. Results for words the user has
 * since changed are dropped, and nothing changes while a photo is open: its place in the list must not shift.
 */
export function useContentSearch(): {
  searching: boolean
  unavailable: boolean
  unanalyzed: number
  /** Photos whose words aren't read yet. */
  unread: number
} {
  const text = useApp((s) => s.query.text ?? '').trim()
  const token = useApp((s) => s.query.search)
  const viewing = useApp((s) => s.viewerIndex != null)
  const groups = useGroupsVersion() // photos analyzed since
  const [found, setFound] = useState<{
    text: string
    token: number | null
    unanalyzed: number
    unread?: number
  } | null>(null)
  const wanted = [...text].length >= MIN_CHARS

  useEffect(() => {
    if (!wanted) return setFound(null)
    let alive = true
    window.picx.searchContent(text).then(
      (r) => alive && setFound({ text, ...r }),
      () => alive && setFound({ text, token: null, unanalyzed: 0 })
    )
    return () => {
      alive = false
    }
  }, [text, wanted, groups])

  const ready = wanted && found?.text === text ? found : null
  useEffect(() => {
    if (!viewing && ready && (ready.token ?? undefined) !== token) useApp.getState().setSearch(ready.token ?? undefined)
  }, [viewing, ready, token])

  return {
    searching: wanted && !ready,
    unavailable: !!ready && ready.token == null,
    unanalyzed: ready?.unanalyzed ?? 0,
    unread: ready?.unread ?? 0
  }
}
