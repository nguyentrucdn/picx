import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { QuickState } from '@shared/types'
import { currentPlatform, FILE_MANAGER } from '../lib/fileManager'
import { isPrintKey, printPicture } from '../lib/print'
import { loadQuickStrip, saveQuickStrip, type StripPrefs } from '../lib/stripPrefs'
import { ZOOM_STEP, actualScale, clampZoom, zoomPercent } from '../lib/zoom'
import { usePreload } from '../lib/preload'
import { isCopyKey, useNote } from '../lib/useNote'
import { errorText } from '../store'
import { Confirm } from './Confirm'
import { FolderStrip, quickSource } from './FolderStrip'
import { LivePhoto } from './LivePhoto'
import { MoreMenu } from './MoreMenu'
import { QuickInfoPanel } from './QuickInfoPanel'
import { VideoPlayer } from './VideoPlayer'

const SLIDE_MS = 3000
const FIT = { scale: 1, x: 0, y: 0 }

/** The quick window: photos and videos opened from outside the library, only to look at. */
export function QuickView(): React.JSX.Element {
  const [state, setState] = useState<QuickState | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState(FIT)
  const [size, setSize] = useState<{ fitted: number; natural: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState(false)
  const [note, showNote] = useNote()
  const [strip, setStrip] = useState<StripPrefs>(loadQuickStrip)
  const [playing, setPlaying] = useState(false) // slideshow
  const [liveToken, setLiveToken] = useState<string | null>(null)
  /** Quarter turns of each photo, only on screen. */
  const [turns, setTurns] = useState<Record<string, number>>({})
  const [trashing, setTrashing] = useState<{ token: string; name: string; linked: string[] } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null)
  const openId = useRef(0)

  useEffect(() => {
    const load = (): void =>
      void window.picx.quickState().then((s) => {
        if (!s) return
        setState(s)
        // The same file's folder arriving later: stay on the file being shown.
        if (s.openId !== openId.current) setToken(s.start)
        openId.current = s.openId
      })
    load()
    return window.picx.onQuick(load)
  }, [])

  const items = useMemo(() => state?.items ?? [], [state])
  const strips = useMemo(() => quickSource(items), [items])
  const pos = items.findIndex((i) => i.token === token)
  const item = pos >= 0 ? items[pos] : undefined
  const photo = item?.kind === 'photo' && !failed

  useEffect(() => {
    setView(FIT)
    setSize(null)
    setFailed(false)
    setError(null)
  }, [token])
  useEffect(() => {
    document.title = item?.name ?? 'picx'
  }, [item?.name])

  const turned = token ? (turns[token] ?? 0) : 0
  const turn = useCallback((d: number) => {
    setView(FIT)
    if (token) setTurns((t) => ({ ...t, [token]: ((t[token] ?? 0) + d + 4) % 4 }))
  }, [token])
  // The photos on either side load once this one is on screen.
  const near = [items[pos + 1], items[pos - 1]].filter((i) => i?.kind === 'photo')
  usePreload(item && (size || failed || item.kind === 'video') ? near.map((i) => `picx://quick/${i.token}`) : [])

  const act = (what: Promise<unknown>): void => {
    setError(null)
    void what.catch((e) => {
      setBusy(false)
      setError(errorText(e))
    })
  }

  const updateStrip = (patch: Partial<StripPrefs>): void => {
    const next = { ...strip, ...patch }
    saveQuickStrip(next)
    setStrip(next)
  }
  useEffect(() => {
    if (!playing) return
    const t = setTimeout(() => {
      const next = items[pos + 1]
      if (next) setToken(next.token)
      else setPlaying(false)
    }, SLIDE_MS)
    return () => clearTimeout(t)
  }, [playing, pos, items])
  const livePlaying = !!item?.live && liveToken === token
  const toggleLive = (): void => {
    if (!item?.live) return
    setView(FIT)
    setLiveToken(livePlaying ? null : token)
  }
  const print = (): void => {
    if (item && photo) act(window.picx.quickPrintable(item.token, turned).then((jpg) => printPicture(jpg, 'image/jpeg')))
  }

  const go = useCallback(
    (d: number) => {
      setPlaying(false)
      setToken((t) => items[items.findIndex((i) => i.token === t) + d]?.token ?? t)
    },
    [items]
  )


  const copy = (): void => {
    if (!item || !photo) return
    act(window.picx.quickCopy(item.token, turned).then(() => showNote('Copied')))
  }
  const askTrash = (): void => {
    if (!item) return
    act(window.picx.quickTrashPlan(item.token).then((linked) => setTrashing({ token: item.token, name: item.name, linked })))
  }
  const trash = async (): Promise<void> => {
    if (!trashing) return
    const gone = trashing.token
    setPlaying(false)
    setTrashing(null)
    // Show the next one first: a file still being read can't be moved on Windows.
    const at = items.findIndex((i) => i.token === gone)
    const others = items.filter((i) => i.token !== gone)
    const next = others[Math.min(at, others.length - 1)]?.token ?? null
    setToken(next)
    await new Promise((r) => setTimeout(r, 50))
    try {
      await window.picx.quickTrash(gone)
      const s = await window.picx.quickState()
      if (!s?.items.length) return window.close()
      setState(s)
      // its Live Photo clip may have been next, and gone too
      setToken((t) => (s.items.some((i) => i.token === t) ? t : s.items[Math.min(at, s.items.length - 1)].token))
    } catch (e) {
      setToken(gone)
      setTimeout(() => setError(`It couldn’t be moved to the trash. ${errorText(e)}`), 50)
    }
  }

  const actual = size ? actualScale(size.natural, size.fitted) : 1
  const zoomAt = useCallback(
    (clientX: number | null, clientY: number | null, next: number): void => {
      const r = stage.current?.getBoundingClientRect()
      if (!r) return
      const cx = clientX == null ? 0 : clientX - r.left - r.width / 2
      const cy = clientY == null ? 0 : clientY - r.top - r.height / 2
      setView((v) => {
        const scale = clampZoom(next, actual)
        if (scale === 1) return FIT
        const k = scale / v.scale
        return { scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }
      })
    },
    [actual]
  )
  const toggleActual = useCallback(() => {
    if (Math.abs(view.scale - actual) < 0.001 || actual <= 1) setView(FIT)
    else zoomAt(null, null, actual)
  }, [view.scale, actual, zoomAt])
  const measure = (): void => {
    const el = img.current
    if (el?.naturalWidth) setSize({ fitted: Math.max(el.clientWidth, el.clientHeight), natural: Math.max(el.naturalWidth, el.naturalHeight) })
  }
  useEffect(() => {
    const el = img.current
    if (!el) return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [token, failed])

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void root.current?.requestFullscreen()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (document.querySelector('dialog[open]')) return
      if (photo && isCopyKey(e)) {
        e.preventDefault()
        return copy()
      }
      if (photo && isPrintKey(e)) {
        e.preventDefault()
        return print()
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'escape') {
        if (playing) setPlaying(false)
        else if (document.fullscreenElement) void document.exitFullscreen()
        else window.close()
      } else if (k === 'arrowright') go(1)
      else if (k === 'arrowleft') go(-1)
      else if (k === 'f') toggleFullscreen()
      else if (k === 's') updateStrip({ collapsed: !strip.collapsed })
      else if (k === 'l' && item?.live) toggleLive()
      else if (k === 'i') setInfo((v) => !v)
      else if (k === 'delete' || k === 'backspace') askTrash()
      else if (photo && k === ']') turn(1)
      else if (photo && k === '[') turn(-1)
      else if (photo && (k === '+' || k === '=')) zoomAt(null, null, view.scale * ZOOM_STEP)
      else if (photo && (k === '-' || k === '_')) zoomAt(null, null, view.scale / ZOOM_STEP)
      else if (photo && k === 'z') toggleActual()
      else if (k === ' ' && video.current) {
        if (video.current.paused) void video.current.play()
        else video.current.pause()
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  if (!item) return <div className="viewer" data-testid="quick" ref={root} />
  const src = `picx://quick/${item.token}`
  const openElsewhere = (): void => act(window.picx.quickOpenElsewhere(item.token))

  return (
    <div className="viewer quick" data-testid="quick" ref={root}>
      <div className="viewer-bar">
        <span className="name" title={item.name}>
          {item.name}
        </span>
        <span className="pos">
          {(pos + 1).toLocaleString()} of {items.length.toLocaleString()}
        </span>
        <div className="spacer" />
        <span className="viewer-tools">
          <button className="ghost" aria-label="Zoom out" title="Zoom out (−)" disabled={!photo} onClick={() => zoomAt(null, null, view.scale / ZOOM_STEP)}>
            −
          </button>
          <button className="ghost zoom-readout" title="Fit / 100 % (Z)" disabled={!photo} onClick={toggleActual} data-testid="zoom-readout">
            {photo && size ? `${zoomPercent(view.scale, size.fitted, size.natural)}%` : ''}
          </button>
          <button className="ghost" aria-label="Zoom in" title="Zoom in (+)" disabled={!photo} onClick={() => zoomAt(null, null, view.scale * ZOOM_STEP)}>
            +
          </button>
          <button className="ghost" aria-label="Rotate left" title="Rotate left, on screen only ([)" disabled={!photo} onClick={() => turn(-1)}>
            ⟲
          </button>
          <button className="ghost" aria-label="Rotate right" title="Rotate right, on screen only (])" disabled={!photo} onClick={() => turn(1)}>
            ⟳
          </button>
          <button className={`ghost ${playing ? 'active' : ''}`} aria-label="Slideshow" title="Slideshow (Esc stops)" disabled={items.length < 2} onClick={() => setPlaying((v) => !v)}>
            ▶
          </button>
          <button className="ghost" aria-label="Full screen" title="Full screen (F)" onClick={toggleFullscreen}>
            ⛶
          </button>
        </span>
        <button className="ghost" title="Copy the photo" disabled={!photo} onClick={copy}>
          Copy
        </button>
        <button className="ghost delete-btn" aria-label="Delete" title="Move to trash (Delete)" onClick={askTrash}>
          🗑 Delete
        </button>
        <button className={`ghost ${info ? 'active' : ''}`} aria-label="Info" title="Info (I)" onClick={() => setInfo((v) => !v)}>
          ⓘ
        </button>
        <button className="ghost" aria-label={`Show in ${FILE_MANAGER}`} title={`Show in ${FILE_MANAGER}`} onClick={() => act(window.picx.quickReveal(item.token))}>
          ↗
        </button>
        <button
          className="ghost"
          disabled={busy}
          title="Add this folder to your library, to rate, edit and organize its photos"
          onClick={() => {
            setBusy(true)
            act(window.picx.quickAddFolder(item.token))
          }}
        >
          {busy ? 'Adding…' : 'Add folder to picx'}
        </button>
        <button className="ghost" onClick={() => act(window.picx.openLibrary())}>
          Open picx
        </button>
        <MoreMenu
          items={[
            { label: 'Print…', disabled: !photo, onClick: print },
            ...(currentPlatform() === 'darwin' ? [{ label: 'Share…', onClick: () => act(window.picx.quickShare(item.token)) }] : [])
          ]}
        />
      </div>
      {error && (
        <div className="viewer-error" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}
      <div className="viewer-body">
        <div className={`viewer-main dock-${strip.dock}`}>
        {items.length > 1 && (
          <FolderStrip
            pages={strips}
            count={items.length}
            current={pos}
            dock={strip.dock}
            collapsed={strip.collapsed}
            size={strip.size}
            version={0}
            onSize={(size) => updateStrip({ size })}
            onPick={(i) => {
              setPlaying(false)
              setToken(items[i].token)
            }}
            onDock={(dock) => updateStrip({ dock })}
            onToggle={() => updateStrip({ collapsed: !strip.collapsed })}
          />
        )}
        <div
          ref={stage}
          className={`stage ${view.scale > 1 ? 'zoomed' : ''}`}
          onWheel={(e) => photo && zoomAt(e.clientX, e.clientY, view.scale * Math.exp(-e.deltaY * 0.0025))}
          onDoubleClick={(e) => {
            if (!photo || (e.target as Element).closest('button')) return
            if (view.scale > 1) setView(FIT)
            else zoomAt(e.clientX, e.clientY, Math.max(2, actual))
          }}
          onMouseDown={(e) => {
            if (view.scale > 1) drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
          }}
          onMouseMove={(e) => {
            const d = drag.current
            if (d) setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }))
          }}
          onMouseUp={() => (drag.current = null)}
          onMouseLeave={() => (drag.current = null)}
        >
          {item.kind === 'video' ? (
            <VideoPlayer key={item.token} ref={video} src={src} openElsewhere={openElsewhere} />
          ) : failed ? (
            <div className="viewer-msg">
              <p>This photo can’t be shown. It may be missing, damaged, or in a format this computer can’t read.</p>
              <button onClick={openElsewhere}>Open in another app</button>
            </div>
          ) : (
            <img
              ref={img}
              key={item.token}
              src={src}
              alt={item.name}
              className={turned % 2 ? 'sideways' : ''}
              draggable={false}
              onLoad={measure}
              onError={() => setFailed(true)}
              style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale}) rotate(${turned * 90}deg)` }}
            />
          )}
          {pos > 0 && (
            <button className="nav-arrow left" aria-label="Previous" onClick={() => go(-1)}>
              ‹
            </button>
          )}
          {pos < items.length - 1 && (
            <button className="nav-arrow right" aria-label="Next" onClick={() => go(1)}>
              ›
            </button>
          )}
          {item.live && photo && (
            <LivePhoto
              src={`picx://quicklive/${item.token}`}
              turned={turned}
              playing={livePlaying}
              onPlay={toggleLive}
              onDone={(bad) => {
                setLiveToken(null)
                if (bad) showNote('This Live Photo can’t be played here.')
              }}
            />
          )}
          {note && (
            <div className="viewer-note" role="status">
              {note}
            </div>
          )}
        </div>
        </div>
        {info && <QuickInfoPanel token={item.token} />}
      </div>
      {trashing && (
        <Confirm title={`Move “${trashing.name}” to the trash?`} confirmLabel="Move to trash" danger onCancel={() => setTrashing(null)} onConfirm={() => void trash()}>
          {trashing.linked.length > 0 && <p>Also moves {trashing.linked.join(', ')}, which {trashing.linked.length > 1 ? 'belong' : 'belongs'} to it.</p>}
        </Confirm>
      )}
    </div>
  )
}
