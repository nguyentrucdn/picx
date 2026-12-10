import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_EDITS,
  isIdentity,
  outputSize,
  type CropRect,
  type EditParams
} from '@shared/edits'
import type { MediaItem } from '@shared/types'
import {
  addClip,
  clipAt,
  fadeAt,
  finishedSize,
  isChanged,
  newProject,
  partAt,
  removePart,
  splitAt,
  toFinished,
  total,
  trimTo,
  videoLook,
  type VideoClip,
  type VideoProject,
  type VideoText
} from '@shared/videoEdits'
import { Confirm } from '../components/Confirm'
import { FILE_MANAGER } from '../lib/fileManager'
import { errorText, useApp } from '../store'
import { autoLookOf } from './auto'
import { CropOverlay } from './CropOverlay'
import { EditHistory } from './history'
import { EditRenderer } from './renderer'
import { buildJob, loadClip } from './videoExport'
import { VideoPanel } from './VideoPanel'
import { VideoPicker } from './VideoPicker'
import { usePlayer } from './videoPlayer'
import { VideoTimeline } from './VideoTimeline'

export interface Crop {
  rect: CropRect
  aspect: number | null
}

/** Cut, join and improve videos; saved as a new one. */
export function VideoEditor(props: { item: MediaItem; joining: MediaItem[] }): React.JSX.Element {
  const { item } = props
  const history = useRef<EditHistory<VideoProject> | null>(null)
  const [project, setProject] = useState<VideoProject | null>(null)
  const [crop, setCrop] = useState<Crop | null>(null)
  const [saving, setSaving] = useState<number | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [discard, setDiscard] = useState(false)
  const [picking, setPicking] = useState(false)
  const [adding, setAdding] = useState(false)
  const player = usePlayer(project)
  const { now, seek, toggle, pause, at } = player
  const frame = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<EditRenderer | null>(null)

  useEffect(() => window.picx.onVideoProgress((p) => setSaving((s) => (s == null ? s : p))), [])
  const opening = useRef(false)
  useEffect(() => {
    if (opening.current) return
    opening.current = true
    void (async () => {
      try {
        const clips: VideoClip[] = []
        for (const m of [item, ...props.joining]) clips.push(await loadClip(m))
        history.current = new EditHistory(newProject(clips))
        setProject(history.current.current)
      } catch (e) {
        setError(errorText(e))
      }
    })()
  }, [item, props.joining])

  const change = useCallback((p: VideoProject, key?: string) => {
    if (!history.current || p === history.current.current) return
    history.current.set(p, key)
    setProject(p)
    setSaved(null)
    setError(null)
  }, [])
  const commit = useCallback(() => history.current?.commit(), [])
  const step = (which: 'undo' | 'redo'): void => {
    const h = history.current
    if (!h || !(which === 'undo' ? h.canUndo : h.canRedo)) return
    setCrop(null)
    setProject(h[which]())
    setSaved(null)
  }

  const changed = project != null && isChanged(project)
  const close = (): void => useApp.setState({ editingVideo: null, joining: [] })
  const leave = (): void => {
    if (saving != null) return
    if (crop) setCrop(null)
    else if (history.current?.dirty && changed && !saved) setDiscard(true)
    else close()
  }

  const clip = project ? project.clips[clipAt(project, now).clip] : null
  // while cropping, the whole picture
  const shown: EditParams = clip
    ? crop
      ? { ...clip.edits, crop: null }
      : clip.edits
    : DEFAULT_EDITS
  const plain = isIdentity(shown)
  const [noGl, setNoGl] = useState(false)
  const size =
    project && clip
      ? crop
        ? (({ w, h }) => ({ width: w, height: h }))(outputSize(clip.width, clip.height, shown))
        : finishedSize(project)
      : null

  const again = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latestDraw = useRef<() => void>(() => undefined)
  const draw = useCallback(() => {
    const v = clip && player.video(clip.key)
    const c = canvas.current
    clearTimeout(again.current)
    if (plain || noGl || !clip || !v || !c) return
    if (v.readyState < 2) {
      again.current = setTimeout(() => latestDraw.current(), 100) // not there yet
      return
    }
    try {
      if (!renderer.current) {
        renderer.current = new EditRenderer(c)
        renderer.current.onContextRestored(() => latestDraw.current())
      }
      const r = renderer.current
      const o = outputSize(clip.width, clip.height, shown)
      const box = frame.current!.getBoundingClientRect()
      const k = Math.min(
        1,
        (Math.min(box.width / o.w, box.height / o.h) || 1) * window.devicePixelRatio
      )
      r.setFrame(v, v.videoWidth, v.videoHeight)
      r.render(shown, Math.max(1, Math.round(o.w * k)), Math.max(1, Math.round(o.h * k)))
    } catch {
      setNoGl(true)
    }
  }, [clip, plain, noGl, JSON.stringify(shown)]) // eslint-disable-line react-hooks/exhaustive-deps
  latestDraw.current = draw
  useEffect(draw, [draw, now])
  useEffect(
    () => () => {
      clearTimeout(again.current)
      renderer.current?.dispose()
      renderer.current = null
    },
    []
  )

  const save = async (): Promise<void> => {
    if (!project) return
    pause()
    setCrop(null)
    setError(null)
    setSaving(0)
    try {
      const r = await window.picx.saveVideo(await buildJob(project))
      if (r) setSaved(r.path)
    } catch (e) {
      setError(errorText(e))
    }
    setSaving(null)
  }

  const onAuto = useCallback(() => {
    const p = history.current?.current
    if (!p) return
    const c = p.clips[clipAt(p, at()).clip]
    const v = player.video(c.key)
    if (!v || v.readyState < 2) return
    void createImageBitmap(v).then((b) => {
      const edits = { ...c.edits, ...videoLook(autoLookOf(b)), preset: null }
      b.close()
      const q = history.current!.current
      change({ ...q, clips: q.clips.map((x) => (x.key === c.key ? { ...x, edits } : x)) })
    })
  }, [change]) // eslint-disable-line react-hooks/exhaustive-deps
  const onAddVideo = useCallback(() => {
    pause()
    setPicking(true)
  }, [pause])
  const onAddMusic = useCallback(() => {
    pause()
    void window.picx.chooseMusic().then((m) => {
      if (m && history.current) change({ ...history.current.current, music: { ...m, volume: 1 } })
    })
  }, [change, pause])
  const pick = async (m: MediaItem): Promise<void> => {
    setPicking(false)
    setAdding(true)
    try {
      const c = await loadClip(m)
      change(addClip(history.current!.current, c))
    } catch (e) {
      setError(errorText(e))
    }
    setAdding(false)
  }
  const panelAt = useMemo(() => at, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (document.querySelector('dialog[open]')) return
      const t = e.target
      const typing =
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLSelectElement ||
        (t instanceof HTMLInputElement && t.type !== 'range')
      const k = e.key.toLowerCase()
      if (typing && k !== 'escape') return e.stopPropagation()
      if (typing) return ((t as HTMLElement).blur(), e.stopPropagation())
      if (!project) {
        if (k === 'escape') leave()
        return
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (k === 'z' || k === 'y'))
        step(k === 'y' || e.shiftKey ? 'redo' : 'undo')
      else if (e.metaKey || e.ctrlKey || e.altKey) return
      else if (t instanceof HTMLInputElement && k.startsWith('arrow'))
        return e.stopPropagation() // a slider's own
      else if (k === 'escape') leave()
      else if (k === ' ') toggle()
      else if (k === 'i' || k === 'o') {
        const p = trimTo(project, k === 'i' ? 'start' : 'end', at())
        change(p)
      } else if (k === 's') change(splitAt(project, at()))
      else if (k === 'delete' || k === 'backspace')
        change(removePart(project, partAt(project, at())))
      else if (k === 'arrowleft') seek(Math.max(0, at() - 100))
      else if (k === 'arrowright') seek(Math.min(total(project), at() + 100))
      else if (k === ',') seek(Math.max(0, at() - 1000 / 30))
      else if (k === '.') seek(Math.min(total(project), at() + 1000 / 30))
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const dragText = (t: VideoText) => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const box = frame.current!.getBoundingClientRect()
    const from = { x: e.clientX, y: e.clientY }
    const move = (ev: PointerEvent): void => {
      const p = history.current!.current
      const x = Math.min(1, Math.max(0, t.x + (ev.clientX - from.x) / box.width))
      const y = Math.min(1, Math.max(0, t.y + (ev.clientY - from.y) / box.height))
      change(
        { ...p, texts: p.texts.map((q) => (q.key === t.key ? { ...q, x, y } : q)) },
        `move-${t.key}`
      )
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      commit()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const ar = size ? size.width / size.height : 1
  const dark = project ? 1 - fadeAt(project, toFinished(project, now)) : 0
  return (
    <div className="editor video-editor" data-testid="video-editor">
      <div className="viewer-bar">
        <button className="ghost" onClick={leave} disabled={saving != null}>
          {saved ? 'Close' : 'Cancel'}
        </button>
        <span className="name">
          {project && project.clips.length > 1 ? `${project.clips.length} videos` : item.name}
        </span>
        <div className="spacer" />
        <button
          className="ghost"
          aria-label="Undo"
          title="Undo"
          disabled={!history.current?.canUndo}
          onClick={() => step('undo')}
        >
          ↶
        </button>
        <button
          className="ghost"
          aria-label="Redo"
          title="Redo"
          disabled={!history.current?.canRedo}
          onClick={() => step('redo')}
        >
          ↷
        </button>
        <button
          className="primary"
          disabled={!changed || saving != null || !!saved || adding}
          onClick={() => void save()}
          data-testid="save-video"
        >
          Save as new video
        </button>
      </div>
      {error && <div className="viewer-error">{error}</div>}
      {saved && (
        <div className="video-saved" role="status">
          Saved {saved.split(/[\\/]/).pop()}.{' '}
          {project && project.clips.length > 1 ? 'The originals are' : 'The original is'} unchanged.{' '}
          <button className="ghost" onClick={() => void window.picx.revealExport(saved)}>
            Show in {FILE_MANAGER}
          </button>
        </div>
      )}
      <div className="editor-body">
        <div className="stage" onClick={crop ? undefined : toggle}>
          {project && clip && (
            <div
              className="video-frame"
              ref={frame}
              style={{ aspectRatio: String(ar), width: `min(100cqw, ${100 * ar}cqh)` }}
              data-testid="video-frame"
            >
              {project.clips.map((c) => (
                <video
                  key={c.key}
                  ref={player.attach(c.key)}
                  src={`picx://original/${c.id}`}
                  crossOrigin="anonymous"
                  preload="auto"
                  playsInline
                  className={c.key === clip.key && (plain || noGl) ? '' : 'hidden'}
                  onLoadedData={draw}
                  onSeeked={draw}
                  onCanPlay={draw}
                  onTimeUpdate={player.tick}
                  onEnded={player.tick}
                  onError={() =>
                    setError('This video can’t be played here, so it can’t be edited.')
                  }
                />
              ))}
              <canvas
                ref={canvas}
                className={plain || noGl ? 'hidden' : ''}
                data-testid="video-canvas"
              />
              {!crop &&
                project.texts.map(
                  (t) =>
                    now >= t.start &&
                    now < t.end && (
                      <div
                        key={t.key}
                        className="video-text"
                        style={{
                          left: `${t.x * 100}%`,
                          top: `${t.y * 100}%`,
                          fontSize: `${t.size * 100}cqh`,
                          color: t.color
                        }}
                        onPointerDown={dragText(t)}
                        onClick={(e) => e.stopPropagation()}
                        data-testid="video-text"
                      >
                        {t.text}
                      </div>
                    )
                )}
              {noGl && !plain && (
                <div className="viewer-note">
                  This computer’s graphics can’t preview these changes.
                </div>
              )}
              {dark > 0 && !crop && <div className="video-fade" style={{ opacity: dark }} />}
              {crop && (
                <CropOverlay
                  rect={crop.rect}
                  aspect={crop.aspect}
                  frameAspect={ar}
                  onChange={(rect) => setCrop({ ...crop, rect })}
                />
              )}
            </div>
          )}
        </div>
        {project && clip && (
          <VideoPanel
            project={project}
            clip={clip}
            crop={crop}
            onCrop={setCrop}
            onChange={change}
            onCommit={commit}
            at={panelAt}
            onAuto={onAuto}
            onAddVideo={onAddVideo}
            onAddMusic={onAddMusic}
          />
        )}
      </div>
      {project?.music && (
        <audio ref={player.music} src={`picx://probe/${project.music.token}`} loop preload="auto" />
      )}
      {project && (
        <VideoTimeline
          project={project}
          now={now}
          playing={player.playing}
          onSeek={seek}
          onToggle={toggle}
          onChange={change}
          onCommit={commit}
        />
      )}
      {picking && <VideoPicker onPick={(m) => void pick(m)} onClose={() => setPicking(false)} />}
      {saving != null && (
        <Confirm
          title="Saving the video…"
          confirmLabel="Stop"
          onConfirm={() => void window.picx.cancelVideo()}
          onCancel={() => void window.picx.cancelVideo()}
        >
          <progress max={1} value={saving} />
        </Confirm>
      )}
      {discard && (
        <Confirm
          title="Discard your changes?"
          confirmLabel="Discard"
          danger
          onCancel={() => setDiscard(false)}
          onConfirm={close}
        >
          <p>The new video hasn’t been saved.</p>
        </Confirm>
      )}
    </div>
  )
}
