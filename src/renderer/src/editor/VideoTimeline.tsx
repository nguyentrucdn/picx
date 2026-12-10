import { memo, useEffect, useRef } from 'react'
import {
  gaps,
  offsetOf,
  partAt,
  removePart,
  moveEdge,
  restoreGap,
  splitAt,
  total,
  type VideoClip,
  type VideoProject
} from '@shared/videoEdits'

const TILE = 64
const HEIGHT = 44
export const clock = (ms: number): string =>
  `${Math.floor(Math.round(ms / 100) / 600)}:${((Math.round(ms / 100) % 600) / 10).toFixed(1).padStart(4, '0')}`

/** Pictures from along the videos. */
const Filmstrip = memo(function Filmstrip(props: { clips: VideoClip[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const key = props.clips.map((c) => `${c.id}-${c.ms}`).join()
  useEffect(() => {
    const c = canvas.current!
    let live = true
    const v = document.createElement('video')
    const n = Math.max(1, Math.min(30, Math.round(c.clientWidth / TILE)))
    c.width = n * TILE * 2
    c.height = HEIGHT * 2
    const ctx = c.getContext('2d')!
    const all = props.clips.reduce((s, x) => s + x.ms, 0)
    const once = (event: string): Promise<void> =>
      new Promise((ok) => {
        const t = setTimeout(ok, 4000)
        v.addEventListener(event, () => (clearTimeout(t), ok()), { once: true })
      })
    void (async () => {
      v.muted = true
      v.preload = 'auto'
      let id = 0
      for (let i = 0; i < n && live; i++) {
        let t = ((i + 0.5) / n) * all
        const clip =
          props.clips.find((x) => (t < x.ms ? true : ((t -= x.ms), false))) ?? props.clips.at(-1)!
        if (clip.id !== id) {
          id = clip.id
          v.src = `picx://original/${id}`
          await once('loadeddata')
        }
        v.currentTime = Math.min(t, clip.ms) / 1000
        await once('seeked')
        if (!live || !v.videoWidth) continue
        const s = Math.max((TILE * 2) / v.videoWidth, (HEIGHT * 2) / v.videoHeight)
        ctx.save()
        ctx.beginPath()
        ctx.rect(i * TILE * 2, 0, TILE * 2, HEIGHT * 2)
        ctx.clip()
        ctx.drawImage(
          v,
          (i + 0.5) * TILE * 2 - (v.videoWidth * s) / 2,
          HEIGHT - (v.videoHeight * s) / 2,
          v.videoWidth * s,
          v.videoHeight * s
        )
        ctx.restore()
      }
      v.removeAttribute('src')
      v.load()
    })()
    return () => {
      live = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={canvas} className="filmstrip" data-testid="filmstrip" />
})

/** What is kept and what is cut, over pictures of the whole. */
export function VideoTimeline(props: {
  project: VideoProject
  now: number
  playing: boolean
  onSeek(t: number): void
  onToggle(): void
  onChange(p: VideoProject, coalesce?: string): void
  onCommit(): void
}): React.JSX.Element {
  const { project: p, now } = props
  const track = useRef<HTMLDivElement>(null)
  const latest = useRef(p)
  latest.current = p
  const all = total(p)
  const here = partAt(p, now)
  const pct = (ms: number): string => `${(ms / all) * 100}%`

  const follow = (e: React.PointerEvent, move: (t: number) => void, atOnce: boolean): void => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const r = track.current!.getBoundingClientRect()
    const at = (x: number): number => Math.min(1, Math.max(0, (x - r.left) / r.width)) * all
    const onMove = (ev: { clientX: number }): void => move(at(ev.clientX))
    if (atOnce) onMove(e)
    const up = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', up)
      props.onCommit()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', up)
  }
  const edge = (i: number, which: 'start' | 'end') => (e: React.PointerEvent) => {
    follow(
      e,
      (t) => {
        const next = moveEdge(latest.current, i, which, t)
        props.onChange(next, `edge-${i}-${which}`)
        // the picture there; at an end, the last one kept
        props.onSeek(which === 'start' ? next.parts[i].start : Math.max(0, next.parts[i].end - 1))
      },
      false
    )
  }
  const handle = (
    i: number,
    which: 'start' | 'end',
    label: string,
    hint: string
  ): React.JSX.Element => {
    const at = p.parts[i][which]
    return (
      <div
        key={`${i}${which}`}
        className={`trim-handle ${which}`}
        role="slider"
        aria-label={label}
        aria-valuenow={Math.round(at)}
        title={hint}
        style={{ left: pct(at) }}
        onPointerDown={edge(i, which)}
      />
    )
  }
  const last = p.parts.length - 1

  return (
    <div className="trim">
      <button
        className="ghost"
        aria-label={props.playing ? 'Pause' : 'Play'}
        onClick={props.onToggle}
      >
        {props.playing ? '❚❚' : '▶'}
      </button>
      <button
        className="ghost"
        aria-label="Previous frame"
        title="Back one frame (,)"
        onClick={() => props.onSeek(Math.max(0, now - 1000 / 30))}
      >
        ‹
      </button>
      <button
        className="ghost"
        aria-label="Next frame"
        title="Forward one frame (.)"
        onClick={() => props.onSeek(Math.min(all, now + 1000 / 30))}
      >
        ›
      </button>
      <button
        className="ghost"
        title="Split here (S)"
        disabled={splitAt(p, now) === p}
        onClick={() => props.onChange(splitAt(p, now))}
      >
        Split
      </button>
      <button
        className="ghost"
        title="Cut out the part the line is on (Delete)"
        disabled={here < 0 || p.parts.length < 2}
        onClick={() => props.onChange(removePart(p, here))}
      >
        Cut out
      </button>
      <span className="trim-time" data-testid="trim-start">
        {clock(p.parts[0].start)}
      </span>
      <div className="trim-track" ref={track} onPointerDown={(e) => follow(e, props.onSeek, true)}>
        <Filmstrip clips={p.clips} />
        {p.clips.slice(1).map((c, i) => (
          <div key={c.key} className="trim-seam" style={{ left: pct(offsetOf(p, i + 1)) }} />
        ))}
        {p.parts.map((x, i) => (
          <div
            key={`${x.start}-${i}`}
            className={`trim-kept ${p.parts.length > 1 && i === here ? 'here' : ''}`}
            style={{ left: pct(x.start), width: pct(x.end - x.start) }}
            data-testid="part"
          />
        ))}
        {gaps(p).map((g) => (
          <div
            key={g.start}
            className="trim-gap"
            style={{ left: pct(g.start), width: pct(g.end - g.start) }}
            data-testid="gap"
          >
            <button
              title="Bring this part back"
              aria-label="Bring back"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => props.onChange(restoreGap(p, g))}
            >
              ↺
            </button>
          </div>
        ))}
        {p.texts.map((t) => (
          <div
            key={t.key}
            className="trim-text"
            style={{ left: pct(t.start), width: pct(t.end - t.start) }}
          />
        ))}
        {p.parts.map((_, i) => [
          i > 0 && handle(i, 'start', `Start of part ${i + 1}`, ''),
          i < last && handle(i, 'end', `End of part ${i + 1}`, '')
        ])}
        {handle(0, 'start', 'Start', 'Start (I: here)')}
        {handle(last, 'end', 'End', 'End (O: here)')}
        <div className="trim-now" style={{ left: pct(now) }} />
      </div>
      <span className="trim-time" data-testid="trim-end">
        {clock(p.parts[last].end)}
      </span>
      <span
        className="muted"
        data-testid="trim-length"
        title={p.speed === 1 ? undefined : 'At the chosen speed'}
      >
        {clock(p.parts.reduce((n, x) => n + x.end - x.start, 0) / p.speed)} kept
      </span>
    </div>
  )
}
