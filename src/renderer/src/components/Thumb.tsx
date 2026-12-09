import { memo, useState } from 'react'
import type { MediaItem } from '@shared/types'
import { SHARP_ABOVE } from '../lib/thumbPref'
import { useApp } from '../store'

export function formatDuration(ms: number | null): string {
  if (!ms) return ''
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export const Thumb = memo(function Thumb(props: {
  item: MediaItem | undefined
  index: number
  size: number
  selected: boolean
  onClick(e: React.MouseEvent, index: number, item: MediaItem): void
  onOpen(index: number): void
  onMenu(index: number, item: MediaItem): void
}): React.JSX.Element {
  const { item, size, selected } = props
  const stacks = useApp((s) => !!s.query.stacks)
  const [noPreview, setNoPreview] = useState(false)
  const sharp = size > SHARP_ABOVE && !noPreview
  const style = { width: size, height: size }
  if (!item) return <div className="tile loading" style={style} />
  const ready = item.thumbState === 'ready'
  return (
    <div
      className={`tile ${selected ? 'selected' : ''} ${item.status === 'offline' ? 'offline' : ''} ${stacks && item.groupSize > 1 ? 'stacked' : ''} ${size < 120 ? 'tiny' : ''}`}
      style={style}
      data-testid="tile"
      data-id={item.id}
      onClick={(e) => props.onClick(e, props.index, item)}
      onDoubleClick={() => props.onOpen(props.index)}
      onContextMenu={(e) => {
        e.preventDefault()
        props.onMenu(props.index, item)
      }}
      title={item.name}
    >
      {ready ? (
        <img
          src={`picx://${sharp ? 'preview' : 'thumb'}/${item.id}?v=${item.editVersion}`}
          alt={item.name}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => sharp && setNoPreview(true)}
        />
      ) : (
        <div className={`placeholder ${item.thumbState}`}>
          <span className="ph-icon">{item.kind === 'video' ? '▶' : '◼'}</span>
          <span className="ph-name">{item.name}</span>
          {item.thumbState === 'unsupported' && <span className="ph-note">No preview</span>}
          {item.thumbState === 'failed' && <span className="ph-note">Can’t read file</span>}
        </div>
      )}
      <div className="badges">
        {item.companionRoles.includes('live_video') && <span className="b">LIVE</span>}
        {item.companionRoles.includes('raw') && <span className="b">RAW</span>}
        {item.editVersion > 0 && <span className="b" data-testid="edited-badge">EDITED</span>}
        {item.kind === 'video' && <span className="b">▶ {formatDuration(item.durationMs)}</span>}
      </div>
      <div className="meta">
        {item.rating > 0 && <span className="stars">{'★'.repeat(item.rating)}</span>}
        {item.flag === 'pick' && <span className="flag pick">⚑</span>}
        {item.flag === 'reject' && <span className="flag reject">✕</span>}
      </div>
      {item.status === 'offline' && <div className="offline-tag">Offline</div>}
      {item.groupSize > 1 && (
        <button
          className="stack-badge"
          data-testid="stack-badge"
          title="Review this group of similar photos"
          onClick={(e) => {
            e.stopPropagation()
            useApp.getState().reviewGroupOf(item)
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          ▣ {item.groupSize}
        </button>
      )}
    </div>
  )
})
