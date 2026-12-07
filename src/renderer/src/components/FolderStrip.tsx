import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MediaPages } from '../lib/mediaPages'
import type { StripDock } from '../lib/stripPrefs'
import { virtualRange } from '../lib/virtualRange'
import { formatDuration } from './Thumb'

const ITEM = 92 // px per thumbnail, including the gap
const DOCKS: { dock: StripDock; label: string }[] = [
  { dock: 'left', label: 'Dock left' },
  { dock: 'right', label: 'Dock right' },
  { dock: 'top', label: 'Dock top' },
  { dock: 'bottom', label: 'Dock bottom' }
]

/** Thumbnails of every item in the viewed photo's folder; only the visible ones are rendered. */
export function FolderStrip(props: {
  pages: MediaPages
  count: number
  current: number
  dock: StripDock
  collapsed: boolean
  /** Changes after each reload of the list, so visible thumbnails are fetched again. */
  version: number
  onPick(index: number): void
  onDock(dock: StripDock): void
  onToggle(): void
}): React.JSX.Element {
  const { pages, count, current, dock, collapsed } = props
  const vertical = dock === 'left' || dock === 'right'
  const scroller = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ offset: 0, size: 0 })
  const [menu, setMenu] = useState(false)
  const [, force] = useState(0)

  useEffect(() => pages.subscribe(() => force((n) => n + 1)), [pages])

  const measure = (): void => {
    const el = scroller.current
    if (el) setScroll({ offset: vertical ? el.scrollTop : el.scrollLeft, size: vertical ? el.clientHeight : el.clientWidth })
  }
  useLayoutEffect(() => {
    measure()
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [vertical, collapsed]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the current item in view (centred when it was out of view).
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || current < 0) return
    const size = vertical ? el.clientHeight : el.clientWidth
    const pos = vertical ? el.scrollTop : el.scrollLeft
    const at = current * ITEM
    if (at < pos || at + ITEM > pos + size) {
      const to = Math.max(0, at - (size - ITEM) / 2)
      if (vertical) el.scrollTop = to
      else el.scrollLeft = to
      measure()
    }
  }, [current, vertical, collapsed, count]) // eslint-disable-line react-hooks/exhaustive-deps

  const [first, last] = virtualRange(scroll.offset, scroll.size || 800, ITEM, count, 4)
  useEffect(() => {
    if (last >= first) pages.ensure(first, last)
  }, [pages, first, last, props.version])

  const items: React.JSX.Element[] = []
  for (let i = first; i <= last; i++) {
    const m = pages.get(i)
    const style = vertical ? { top: i * ITEM } : { left: i * ITEM }
    items.push(
      <button
        key={m ? m.id : `p${i}`}
        className={`strip-item ${i === current ? 'current' : ''}`}
        style={style}
        title={m?.name}
        data-testid="strip-item"
        onClick={() => props.onPick(i)}
      >
        {m && m.thumbState === 'ready' && <img src={`picx://thumb/${m.id}?v=${m.editVersion}`} alt="" draggable={false} />}
        {m?.kind === 'video' && <span className="strip-video">▶ {m.durationMs ? formatDuration(m.durationMs) : ''}</span>}
      </button>
    )
  }

  const head = (
    <div className="strip-head">
      <button className="ghost strip-toggle" onClick={props.onToggle} title={collapsed ? 'Show the folder strip (S)' : 'Hide the folder strip (S)'} data-testid="strip-toggle">
        {collapsed ? '▸' : '▾'} {count.toLocaleString()}
      </button>
      <div className="menu-wrap">
        <button className="ghost" onClick={() => setMenu((v) => !v)} title="Strip position" data-testid="strip-menu">
          ⋯
        </button>
        {menu && (
          <div className={`menu strip-dock-menu ${dock === 'right' ? 'right' : ''}`} onMouseLeave={() => setMenu(false)}>
            {DOCKS.map((d) => (
              <button
                key={d.dock}
                className={`menu-item ${d.dock === dock ? 'accent' : ''}`}
                onClick={() => {
                  setMenu(false)
                  props.onDock(d.dock)
                }}
              >
                {d.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )

  return (
    <div className={`strip ${vertical ? 'vertical' : 'horizontal'} ${collapsed ? 'collapsed' : ''}`} data-testid="strip">
      {head}
      {!collapsed && (
        <div ref={scroller} className="strip-scroll" onScroll={measure}>
          <div className="strip-track" style={vertical ? { height: count * ITEM } : { width: count * ITEM }}>
            {items}
          </div>
        </div>
      )}
    </div>
  )
}
