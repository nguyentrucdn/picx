import { useVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MediaItem, TimelineBucket } from '@shared/types'
import { reportActivity } from '../lib/analysis'
import { buildRows, offsetOfItem, rowIndexOfItem } from '../lib/layout'
import type { MediaPages } from '../lib/mediaPages'
import { useApp } from '../store'
import { Thumb } from './Thumb'
import { useWheelSize } from '../lib/useWheelSize'
import { THUMB } from '../lib/thumbPref'
import { TILE_MENU } from '../lib/contextMenu'

const GAP = 4
const PAD = 16
const HEADER_H = 44

export function TimelineGrid(props: {
  pages: MediaPages
  buckets: TimelineBucket[]
  headers: boolean
  scrollToIndex?: number | null
  /** Extra controls beside a section's heading. */
  headerExtra?: (key: string) => React.ReactNode
}): React.JSX.Element {
  const { pages, buckets, headers } = props
  const parentRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const selection = useApp((s) => s.selection)
  const select = useApp((s) => s.select)
  const openViewer = useApp((s) => s.openViewer)
  const thumbSize = useApp((s) => s.thumbSize)
  useWheelSize(parentRef, thumbSize, THUMB, useApp((s) => s.setThumbSize))
  const anchor = useRef<number | null>(null)

  const [, force] = useState(0)
  useEffect(() => pages.subscribe(() => force((n) => n + 1)), [pages])

  useLayoutEffect(() => {
    const el = parentRef.current!
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const inner = Math.max(0, width - PAD * 2)
  const columns = Math.max(1, Math.floor((inner + GAP) / (thumbSize + GAP)))
  const tile = Math.floor((inner - GAP * (columns - 1)) / columns)
  const rows = useMemo(() => buildRows(buckets, columns, headers, navigator.language), [buckets, columns, headers])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (i) => (rows[i]?.type === 'header' ? HEADER_H : tile + GAP),
    overscan: 4
  })
  useEffect(() => virtualizer.measure(), [tile, rows, virtualizer])

  const vItems = virtualizer.getVirtualItems()
  useEffect(() => {
    const cellRows = vItems.map((v) => rows[v.index]).filter((r) => r?.type === 'cells')
    if (!cellRows.length) return
    const first = cellRows[0] as { startIndex: number }
    const last = cellRows[cellRows.length - 1] as { startIndex: number; count: number }
    pages.ensure(first.startIndex, last.startIndex + last.count - 1)
  })

  // Changing the thumbnail size keeps the same photos in view: the first one on screen when the user last scrolled
  // (−1: the very top). The grid settles over a few renders, which also scroll it, so its place is restored after each.
  const topItem = useRef(-1)
  const settling = useRef(0)
  const onScroll = (): void => {
    reportActivity()
    if (performance.now() < settling.current) return
    const y = parentRef.current?.scrollTop ?? 0
    const row = virtualizer.getVirtualItems().find((v) => rows[v.index]?.type === 'cells' && v.end > y)
    const r = row && rows[row.index]
    if (r?.type === 'cells') topItem.current = y < HEADER_H ? -1 : r.startIndex
  }
  const sized = useRef(thumbSize)
  useLayoutEffect(() => {
    if (sized.current !== thumbSize) settling.current = performance.now() + 200
    sized.current = thumbSize
    if (performance.now() >= settling.current) return
    const y = topItem.current < 0 ? 0 : Math.max(0, offsetOfItem(rows, topItem.current, tile + GAP, HEADER_H))
    const restore = (): void => void (parentRef.current && (parentRef.current.scrollTop = y))
    const frame = requestAnimationFrame(restore)
    return () => cancelAnimationFrame(frame)
  })

  const scrolledAt = useRef(thumbSize)
  useEffect(() => {
    if (scrolledAt.current !== thumbSize) {
      scrolledAt.current = thumbSize // only the size changed: the effect above keeps the place
      return
    }
    if (props.scrollToIndex == null) return
    const r = rowIndexOfItem(rows, props.scrollToIndex)
    if (r >= 0) virtualizer.scrollToIndex(r, { align: 'auto' })
  }, [props.scrollToIndex, rows, virtualizer])

  const onClick = useCallback(
    (e: React.MouseEvent, index: number, item: MediaItem) => {
      if (e.shiftKey && anchor.current != null) {
        const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)]
        const ids: number[] = []
        for (let i = a; i <= b; i++) {
          const it = pages.get(i)
          if (it) ids.push(it.id)
        }
        select(ids, e.metaKey || e.ctrlKey ? 'add' : 'replace')
        return
      }
      anchor.current = index
      select([item.id], e.metaKey || e.ctrlKey ? 'toggle' : 'replace')
    },
    [pages, select]
  )

  // Right-click: on a tile outside the selection, that tile alone; then the selection bar shows its menu.
  const onMenu = useCallback(
    (index: number, item: MediaItem) => {
      if (!useApp.getState().selection.has(item.id)) {
        anchor.current = index
        select([item.id], 'replace')
      }
      window.dispatchEvent(new Event(TILE_MENU))
    },
    [select]
  )

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && anchor.current != null) openViewer(anchor.current)
    if (e.key === 'Escape') select([], 'replace')
  }

  return (
    <div ref={parentRef} className="grid-scroll" tabIndex={0} onKeyDown={onKeyDown} onScroll={onScroll} onWheel={() => (settling.current = 0)} onPointerDown={() => (settling.current = 0)} data-testid="grid">
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {vItems.map((v) => {
          const row = rows[v.index]
          if (!row) return null
          return (
            <div
              key={v.key}
              className={row.type === 'header' ? 'grid-header' : 'grid-row'}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, height: v.size, transform: `translateY(${v.start}px)` }}
            >
              {row.type === 'header' ? (
                <>
                  <span>{row.label}</span>
                  {props.headerExtra?.(row.key)}
                </>
              ) : (
                Array.from({ length: row.count }, (_, k) => {
                  const index = row.startIndex + k
                  const item = pages.get(index)
                  return (
                    <Thumb
                      key={index}
                      index={index}
                      item={item}
                      size={tile}
                      selected={!!item && selection.has(item.id)}
                      onClick={onClick}
                      onOpen={openViewer}
                      onMenu={onMenu}
                    />
                  )
                })
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
