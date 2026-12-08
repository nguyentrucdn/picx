import { useCallback, useEffect, useRef, useState } from 'react'

/** A short message that goes away by itself. */
export function useNote(): [string | null, (text: string) => void] {
  const [note, setNote] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = useCallback((text: string) => {
    clearTimeout(timer.current)
    setNote(text)
    timer.current = setTimeout(() => setNote(null), 1800)
  }, [])
  return [note, show]
}

/** Whether ⌘C / Ctrl+C means "copy the photo": not while typing or with text selected. */
export function isCopyKey(e: KeyboardEvent): boolean {
  if (e.key.toLowerCase() !== 'c' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return false
  if (e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type !== 'range')) return false
  return !window.getSelection()?.toString()
}
