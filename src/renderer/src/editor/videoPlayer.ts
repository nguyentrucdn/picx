import { useCallback, useEffect, useRef, useState } from 'react'
import {
  clipAt,
  fadeAt,
  finishedMs,
  offsetOf,
  partAt,
  toFinished,
  type VideoProject
} from '@shared/videoEdits'

export interface Player {
  now: number
  playing: boolean
  /** The time right now, for handlers. */
  at(): number
  /** Connects a clip's <video>. */
  attach(key: string): (e: HTMLVideoElement | null) => void
  music: React.RefObject<HTMLAudioElement | null>
  video(key: string): HTMLVideoElement | undefined
  seek(t: number): void
  toggle(): void
  pause(): void
  /** For the videos' own events. */
  tick(): void
}

/** Plays what is kept of the videos, one after another, as they will sound and move. */
export function usePlayer(project: VideoProject | null): Player {
  const p = useRef(project)
  p.current = project
  const videos = useRef(new Map<string, HTMLVideoElement>())
  const refs = useRef(new Map<string, (e: HTMLVideoElement | null) => void>())
  const music = useRef<HTMLAudioElement>(null)
  const time = useRef(0)
  /** The clip being shown. */
  const shown = useRef('')
  const on = useRef(false)
  const gains = useRef(new Map<HTMLVideoElement, GainNode>())
  const audio = useRef<AudioContext | null>(null)
  const [now, setNow] = useState(0)
  const [playing, setPlaying] = useState(false)

  const attach = useCallback((key: string) => {
    let f = refs.current.get(key)
    if (!f) {
      f = (e) => void (e ? videos.current.set(key, e) : videos.current.delete(key))
      refs.current.set(key, f)
    }
    return f
  }, [])

  const syncMusic = useCallback((force: boolean) => {
    const m = music.current
    if (!m || !p.current || !m.duration) return
    const want = (toFinished(p.current, time.current) / 1000) % m.duration
    if (force || Math.abs(m.currentTime - want) > 0.4) m.currentTime = want
  }, [])

  /** Sound, speed and fades as they are at this moment. */
  const sound = useCallback(() => {
    const q = p.current
    if (!q) return
    const fade = fadeAt(q, toFinished(q, time.current))
    for (const v of videos.current.values()) {
      v.muted = q.mute || q.volume === 0
      v.volume = Math.min(1, q.volume) * fade
      if (v.playbackRate !== q.speed) v.playbackRate = q.speed
      let g = gains.current.get(v)
      if (!g && q.volume > 1) {
        // louder than the video itself
        const ctx = (audio.current ??= new AudioContext())
        g = ctx.createGain()
        ctx.createMediaElementSource(v).connect(g).connect(ctx.destination)
        gains.current.set(v, g)
      }
      if (g) g.gain.value = Math.max(1, q.volume)
    }
    if (music.current) music.current.volume = Math.min(1, (q.music?.volume ?? 1) * fade)
  }, [])

  const show = useCallback(
    (t: number) => {
      const q = p.current
      if (!q) return
      const { clip, ms } = clipAt(q, t)
      const c = q.clips[clip]
      for (const [k, v] of videos.current) if (k !== c.key) v.pause()
      shown.current = c.key
      const v = videos.current.get(c.key)
      if (v) {
        v.currentTime = ms / 1000
        if (on.current) void v.play().catch(() => undefined)
      }
      time.current = t
      setNow(t)
      sound()
    },
    [sound]
  )

  const seek = useCallback(
    (t: number) => {
      show(t)
      syncMusic(true)
    },
    [show, syncMusic]
  )

  const pause = useCallback(() => {
    on.current = false
    setPlaying(false)
    for (const v of videos.current.values()) v.pause()
    music.current?.pause()
  }, [])

  const toggle = useCallback(() => {
    const q = p.current
    if (!q) return
    if (on.current) return pause()
    let t = time.current
    if (partAt(q, t) < 0 || t >= q.parts.at(-1)!.end - 50)
      t = q.parts.find((x) => x.start > t)?.start ?? q.parts[0].start
    on.current = true
    setPlaying(true)
    if (audio.current?.state === 'suspended') void audio.current.resume()
    const { clip } = clipAt(q, t)
    if (t !== time.current || q.clips[clip].key !== shown.current) show(t)
    else
      void videos.current
        .get(shown.current)
        ?.play()
        .catch(() => undefined)
    sound()
    syncMusic(true)
    if (q.music) void music.current?.play().catch(() => undefined)
  }, [pause, show, sound, syncMusic])

  const tick = useCallback(() => {
    const q = p.current
    if (!q || !on.current) return
    const clip = q.clips.findIndex((c) => c.key === shown.current)
    const v = videos.current.get(shown.current)
    if (clip < 0 || !v || v.seeking) return
    const from = offsetOf(q, clip)
    const t = v.ended
      ? from + q.clips[clip].ms
      : Math.min(from + v.currentTime * 1000, from + q.clips[clip].ms)
    const before = partAt(q, time.current)
    if (partAt(q, t) >= 0 && !v.ended) {
      time.current = t
      setNow(t)
      sound()
      syncMusic(false)
      return
    }
    // past the end of a part, or of a video
    const next =
      partAt(q, t) >= 0 ? t : q.parts.find((x, i) => i > before && x.start >= t - 1)?.start
    if (next != null && next < (q.parts.at(-1)?.end ?? 0)) return show(next)
    pause()
    seek(q.parts[0].start)
  }, [pause, seek, show, sound, syncMusic])

  useEffect(() => {
    if (!playing) return
    let frame = 0
    const loop = (): void => {
      tick()
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [playing, tick])

  // Something changed: stay where we are, with the right video showing.
  useEffect(() => {
    if (!project) return
    const t = Math.min(
      time.current,
      project.clips.reduce((n, c) => n + c.ms, 0)
    )
    if (t !== time.current || project.clips[clipAt(project, t).clip].key !== shown.current) show(t)
    else sound()
    const m = music.current
    if (m && project.music && on.current && m.paused) {
      syncMusic(true)
      void m.play().catch(() => undefined)
    }
    if (!finishedMs(project)) pause()
  }, [project, show, sound, pause, syncMusic])

  useEffect(
    () => () => {
      void audio.current?.close()
    },
    []
  )

  return {
    now,
    playing,
    at: () => time.current,
    attach,
    music,
    video: (k) => videos.current.get(k),
    seek,
    toggle,
    pause,
    tick
  }
}
