import { useEffect, useRef, useState } from 'react'
import type { MediaItem } from '@shared/types'
import { Confirm } from '../components/Confirm'
import { FILE_MANAGER } from '../lib/fileManager'
import { errorText, useApp } from '../store'

const MIN_MS = 200
const clock = (ms: number): string => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(1).padStart(4, '0')}`

/** Trim, rotate or mute a video, saved as a new one. */
export function VideoEditor(props: { item: MediaItem }): React.JSX.Element {
  const { item } = props
  const video = useRef<HTMLVideoElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const [length, setLength] = useState(0)
  const [range, setRange] = useState({ start: 0, end: 0 })
  const [now, setNow] = useState(0)
  const [turns, setTurns] = useState(0)
  const [mute, setMute] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [saving, setSaving] = useState<number | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [discard, setDiscard] = useState(false)
  useEffect(() => window.picx.onVideoProgress((p) => setSaving((s) => (s == null ? s : p))), [])

  const changed = length > 0 && (range.start > 0 || range.end < length || turns !== 0 || mute)
  const close = (): void => useApp.setState({ editingVideo: null })
  const leave = (): void => {
    if (saving != null) return
    if (changed && !saved) setDiscard(true)
    else close()
  }
  const seek = (ms: number): void => {
    if (video.current) video.current.currentTime = ms / 1000
    setNow(ms)
  }
  /** Move one end of the part to keep, and show the picture there. */
  const setEnd = (which: 'start' | 'end', ms: number): void => {
    setSaved(null)
    const v = which === 'start' ? Math.min(Math.max(0, ms), range.end - MIN_MS) : Math.max(Math.min(length, ms), range.start + MIN_MS)
    setRange({ ...range, [which]: v })
    seek(v)
  }
  const toggle = (): void => {
    const v = video.current
    if (!v) return
    if (!v.paused) return v.pause()
    if (now < range.start || now >= range.end - 50) seek(range.start)
    void v.play()
  }
  const tick = (): void => {
    const v = video.current
    if (!v) return
    const ms = v.currentTime * 1000
    setNow(ms)
    if (!v.paused && ms >= range.end) {
      v.pause()
      seek(range.start)
    }
  }
  // "timeupdate" comes only a few times a second; stop at the end of the part more exactly than that
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const loop = (): void => {
      tick()
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (): Promise<void> => {
    video.current?.pause()
    setError(null)
    setSaving(0)
    try {
      const r = await window.picx.saveVideo(item.id, { startMs: range.start, endMs: range.end, turns, mute })
      if (r) setSaved(r.path)
    } catch (e) {
      setError(errorText(e))
    }
    setSaving(null)
  }

  const drag = (which: 'start' | 'end' | 'now') => (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const r = track.current!.getBoundingClientRect()
    const at = (x: number): number => Math.min(1, Math.max(0, (x - r.left) / r.width)) * length
    const move = (ev: { clientX: number }): void => (which === 'now' ? seek(at(ev.clientX)) : setEnd(which, at(ev.clientX)))
    if (which === 'now') move(e)
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'escape') leave()
      else if (k === ' ') toggle()
      else if (k === 'i') setEnd('start', now)
      else if (k === 'o') setEnd('end', now)
      else if (k === 'arrowleft') seek(Math.max(0, now - 100))
      else if (k === 'arrowright') seek(Math.min(length, now + 100))
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const pct = (ms: number): string => `${length ? (ms / length) * 100 : 0}%`
  return (
    <div className="editor video-editor" data-testid="video-editor">
      <div className="viewer-bar">
        <button className="ghost" onClick={leave} disabled={saving != null}>
          {saved ? 'Close' : 'Cancel'}
        </button>
        <span className="name">{item.name}</span>
        <div className="spacer" />
        <button className="ghost" aria-label="Rotate left" onClick={() => (setSaved(null), setTurns((turns + 3) % 4))}>
          ⟲
        </button>
        <button className="ghost" aria-label="Rotate right" onClick={() => (setSaved(null), setTurns((turns + 1) % 4))}>
          ⟳
        </button>
        <button className={`ghost ${mute ? 'active' : ''}`} aria-pressed={mute} onClick={() => (setSaved(null), setMute(!mute))}>
          {mute ? '🔇 Muted' : '🔊 Sound'}
        </button>
        <button className="primary" disabled={!changed || saving != null || !!saved} onClick={() => void save()} data-testid="save-video">
          Save as new video
        </button>
      </div>
      {error && <div className="viewer-error">{error}</div>}
      {saved && (
        <div className="video-saved" role="status">
          Saved {saved.split(/[\\/]/).pop()}. The original is unchanged.{' '}
          <button className="ghost" onClick={() => void window.picx.revealExport(saved)}>
            Show in {FILE_MANAGER}
          </button>
        </div>
      )}
      <div className="stage" onClick={toggle}>
        <video
          ref={video}
          src={`picx://original/${item.id}`}
          crossOrigin="anonymous"
          muted={mute}
          className={turns % 2 ? 'sideways' : ''}
          style={{ transform: `rotate(${turns * 90}deg)` }}
          onLoadedMetadata={(e) => {
            const ms = e.currentTarget.duration * 1000
            if (!Number.isFinite(ms)) return setError('This kind of video can’t be edited.')
            setLength(ms)
            setRange({ start: 0, end: ms })
          }}
          onTimeUpdate={tick}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onError={() => setError('This video can’t be played here, so it can’t be edited.')}
        />
      </div>
      <div className="trim">
        <button className="ghost" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
          {playing ? '❚❚' : '▶'}
        </button>
        <span className="trim-time" data-testid="trim-start">
          {clock(range.start)}
        </span>
        <div className="trim-track" ref={track} onPointerDown={drag('now')}>
          <div className="trim-kept" style={{ left: pct(range.start), width: pct(range.end - range.start) }} />
          <div className="trim-now" style={{ left: pct(now) }} />
          <div className="trim-handle" role="slider" aria-label="Start" aria-valuenow={Math.round(range.start)} title="Start (I: here)" style={{ left: pct(range.start) }} onPointerDown={drag('start')} />
          <div className="trim-handle" role="slider" aria-label="End" aria-valuenow={Math.round(range.end)} title="End (O: here)" style={{ left: pct(range.end) }} onPointerDown={drag('end')} />
        </div>
        <span className="trim-time" data-testid="trim-end">
          {clock(range.end)}
        </span>
        <span className="muted" data-testid="trim-length">
          {clock(range.end - range.start)} kept
        </span>
      </div>
      {saving != null && (
        <Confirm title="Saving the video…" confirmLabel="Stop" onConfirm={() => void window.picx.cancelVideo()} onCancel={() => void window.picx.cancelVideo()}>
          <progress max={1} value={saving} />
        </Confirm>
      )}
      {discard && (
        <Confirm title="Discard your changes?" confirmLabel="Discard" danger onCancel={() => setDiscard(false)} onConfirm={close}>
          <p>The new video hasn’t been saved.</p>
        </Confirm>
      )}
    </div>
  )
}
