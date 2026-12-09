import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { wheelSize } from './thumbPref'

type Range = { min: number; max: number; step: number }

/**
 * ⌘/Ctrl + scroll (and a trackpad pinch, which arrives as one) over this element changes the size instead of scrolling
 * or zooming the page. Small steps add up between changes. The element can be replaced (the strip docked elsewhere):
 * the listener follows it.
 */
export function useWheelSize(
  el: React.RefObject<HTMLElement | null>,
  value: number,
  range: Range,
  onChange: (n: number) => void,
  on = true
): void {
  const latest = useRef({ value, range, onChange, exact: value })
  useLayoutEffect(() => {
    const l = latest.current
    if (Math.round(l.exact / range.step) * range.step !== value) l.exact = value // changed elsewhere
    l.value = value
    l.range = range
    l.onChange = onChange
  })
  // made once, so the same listener can be taken off again
  const [onWheel] = useState(() => (e: WheelEvent): void => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const l = latest.current
    l.exact = wheelSize(l.exact, l.range, e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY)
    const n = Math.round(l.exact / l.range.step) * l.range.step
    if (n !== l.value) l.onChange(n)
  })
  const attached = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const node = on ? el.current : null
    if (node === attached.current) return
    attached.current?.removeEventListener('wheel', onWheel)
    node?.addEventListener('wheel', onWheel, { passive: false })
    attached.current = node
  })
  useEffect(() => () => attached.current?.removeEventListener('wheel', onWheel), [onWheel])
}
