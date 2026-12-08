import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { mirrorEdits, normalizeEdits, turnEdits, type EditParams } from '@shared/edits'
import { BROWSER_PHOTO_EXT, extOf } from '@shared/formats'
import type { Flag, MediaItem, MediaQuery } from '@shared/types'
import { renderFullRes } from '../editor/exportImage'
import { frameOf } from '../editor/frame'
import { applyQuickEdit } from '../editor/quickEdit'
import { reportActivity } from '../lib/analysis'
import { usePreload } from '../lib/preload'
import { isCopyKey, useNote } from '../lib/useNote'
import { MediaPages } from '../lib/mediaPages'
import { loadStripPrefs, saveStripPrefs, type StripPrefs } from '../lib/stripPrefs'
import { ZOOM_STEP, actualScale, clampZoom, zoomPercent } from '../lib/zoom'
import { errorText, useApp } from '../store'
import { currentPlatform, FILE_MANAGER } from '../lib/fileManager'
import { isPrintKey, printPicture } from '../lib/print'
import { FolderStrip, librarySource } from './FolderStrip'
import { LivePhoto } from './LivePhoto'
import { EditActions } from './EditActions'
import { InfoPanel } from './InfoPanel'
import { TrashDialog } from './TrashDialog'
import { VideoPlayer } from './VideoPlayer'

const SLIDE_MS = 3000

interface View {
  scale: number
  x: number
  y: number
}
const FIT: View = { scale: 1, x: 0, y: 0 }

/** A photo as the viewer shows it: the original when the browser can read it, otherwise picx's preview. */
const photoUrl = (m: MediaItem): string =>
  m.editVersion === 0 && BROWSER_PHOTO_EXT.includes(extOf(m.name)) ? `picx://original/${m.id}` : `picx://preview/${m.id}?v=${m.editVersion}`
/** Longest side of a copied edited photo, as for others (main/copyImage). */
const COPY_MAX = 4096

const canEdit = (m: MediaItem): boolean => m.kind === 'photo' && m.thumbState === 'ready'

/**
 * One photo or video at a time. Opened from a grid (`pages[viewerIndex]`), it then moves through every item in that
 * item's folder, shown in the folder strip.
 */
export function Viewer(props: { pages: MediaPages; count: number }): React.JSX.Element | null {
  const { pages } = props
  const gridIndex = useApp((s) => s.viewerIndex)!
  const openEditor = useApp((s) => s.openEditor)
  const close = useApp((s) => s.closeViewer)
  const [, force] = useState(0)
  const [info, setInfo] = useState(false)
  const [view, setView] = useState<View>(FIT)
  const [override, setOverride] = useState<{ id: number; rating?: number; flag?: Flag } | null>(null)
  const [useFallback, setUseFallback] = useState(false)
  const [version, setVersion] = useState(0)
  const [size, setSize] = useState<{ fitted: number; natural: number } | null>(null)
  const [strip, setStrip] = useState<StripPrefs>(loadStripPrefs)
  const [playing, setPlaying] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [trashing, setTrashing] = useState<MediaItem | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, showNote] = useNote()
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null)
  const edits = useRef<Promise<unknown>>(Promise.resolve())

  // The double-click that opened the viewer selects text underneath; clear it.
  useEffect(() => window.getSelection()?.removeAllRanges(), [])

  // The grid item that opened the viewer; its folder becomes the list.
  useEffect(() => pages.subscribe(() => force((n) => n + 1)), [pages])
  useEffect(() => pages.ensure(gridIndex, gridIndex), [pages, gridIndex])
  const [target] = useState(() => useApp.getState().viewerTarget?.id ?? null)
  const opened = target == null ? pages.get(gridIndex) : undefined

  // Folder list, keyed by an item in that folder (the anchor) — replaced when the anchor itself is trashed.
  const [anchor, setAnchor] = useState<number | null>(target)
  useEffect(() => {
    if (anchor == null && opened) setAnchor(opened.id)
  }, [anchor, opened])
  const query = useMemo<MediaQuery | null>(() => (anchor == null ? null : { sort: 'taken_asc', dirOf: anchor }), [anchor])
  const list = useMemo(() => (query ? new MediaPages(query) : null), [query])
  const strips = useMemo(() => (list ? librarySource(list) : null), [list])
  const [count, setCount] = useState(0)
  const countRef = useRef(0) // latest count for key handling between a load and the next render
  const [pos, setPos] = useState(-1)
  const want = useRef<number | null>(null) // item to show after the next (re)load
  const posRef = useRef(pos)
  posRef.current = pos
  const [reload, setReload] = useState(0)
  const [loaded, setLoaded] = useState(0) // bumps after each (re)load so the strip refetches what it shows
  const navSeq = useRef(0)
  const lastShown = useRef<MediaItem | undefined>(undefined)
  /** The item the user chose (by navigating, opening, or after a trash) — followed when positions shift. */
  const intended = useRef<number | null>(null)
  /** Arrow presses made before the folder list has loaded, applied once it has. */
  const pendingSteps = useRef(0)

  useEffect(() => list?.subscribe(() => force((n) => n + 1)), [list])
  useEffect(() => {
    if (!list || !query) return
    let alive = true
    // The item to keep on screen; null when the user stepped to a position whose item hasn't loaded yet.
    const id = want.current ?? intended.current ?? (posRef.current < 0 ? query.dirOf! : null)
    const seq = navSeq.current
    list.invalidate()
    void Promise.all([window.picx.countMedia(query), id == null ? -1 : window.picx.mediaPosition(query, id)]).then(([n, p]) => {
      if (!alive) return
      if (n === 0) return close()
      countRef.current = n
      setCount(n)
      // The user moved on while this ran: stay where they are. Otherwise follow the chosen item to its new position.
      if (navSeq.current !== seq || id == null) setPos((cur) => Math.min(Math.max(0, cur), n - 1))
      else if (p >= 0) {
        const to = Math.min(Math.max(0, p + pendingSteps.current), n - 1)
        pendingSteps.current = 0
        intended.current = to === p ? id : null
        posRef.current = to
        setPos(to)
      } else {
        intended.current = null // it's gone: whatever now sits at this position
        setPos(Math.min(Math.max(0, posRef.current), n - 1))
      }
      want.current = null
      setLoaded((v) => v + 1)
    })
    return () => {
      alive = false
    }
  }, [list, query, reload, close])

  // While a new page loads, keep showing the last item rather than an empty viewer.
  const atPos = list && pos >= 0 ? list.get(pos) : undefined
  const raw: MediaItem | undefined = (pos >= 0 ? atPos : opened) ?? lastShown.current
  lastShown.current = raw
  // Learn the chosen item only from the list itself, never from the placeholder shown while it loads.
  if (intended.current == null && atPos) intended.current = atPos.id
  useEffect(() => {
    if (list && pos >= 0) list.ensure(Math.max(0, pos - 1), Math.min(count - 1, pos + 1))
  }, [list, pos, count])

  // Library changes (scans, saves, trash): refetch, keeping the same item on screen.
  useEffect(
    () =>
      // The item to keep on screen is read when the reload starts, not now: the user may move on in between.
      window.picx.onLibraryChanged(() => setReload((n) => n + 1)),
    []
  )

  useEffect(() => {
    setView(FIT)
    setUseFallback(false)
    setOverride(null)
    setSize(null)
  }, [raw?.id])

  const lastEdit = useApp((s) => s.lastEdit)
  const base = raw && lastEdit?.id === raw.id ? { ...raw, editVersion: lastEdit.version } : raw
  const item: MediaItem | undefined = base && override?.id === base.id ? { ...base, ...override } : base
  /** What ratings, flags, edits and trash act on: only an item actually loaded at the current position. */
  const current: MediaItem | undefined = pos < 0 || atPos || (item && item.id === intended.current) ? item : undefined

  // Opened from a collection or a person: the folder's photos that are in it can be taken out.
  const collectionId = useApp((s) => s.query.collectionId)
  const personId = useApp((s) => s.query.personId)
  const grouping = useApp((s) => !!s.query.stacks)
  const currentId = current?.id
  const [inCollection, setInCollection] = useState<number | null>(null)
  useEffect(() => {
    if ((collectionId == null && personId == null) || currentId == null) return
    let alive = true
    // Grouped, a photo counts if it is in the collection itself or stands for its group there.
    const at = (stacks: boolean): Promise<number> => window.picx.mediaPosition({ sort: 'taken_desc', collectionId, personId, stacks }, currentId)
    void Promise.all([at(false), grouping ? at(true) : -1]).then((p) => alive && setInCollection(p.some((n) => n >= 0) ? currentId : null))
    return () => {
      alive = false
    }
  }, [collectionId, personId, grouping, currentId, loaded])

  const show = useCallback(
    (n: number, fromSlideshow = false) => {
      if (!fromSlideshow) setPlaying(false)
      reportActivity()
      if (n >= 0 && n < countRef.current) {
        navSeq.current++
        posRef.current = n
        intended.current = list?.get(n)?.id ?? null
        setPos(n)
      }
    },
    [list]
  )
  /** Step from the latest position, so quick presses never land on a stale one. */
  const go = useCallback(
    (d: number) => {
      if (posRef.current < 0) {
        pendingSteps.current += d // still loading the folder: remember the press
        setPlaying(false)
        return
      }
      show(posRef.current + d)
    },
    [show]
  )

  const rate = useCallback(
    (rating: number) => {
      if (!current) return
      setOverride((o) => ({ ...(o?.id === current.id ? o : {}), id: current.id, rating }))
      void window.picx.setRating([current.id], rating).then(() => setVersion((v) => v + 1))
    },
    [current]
  )
  const flag = useCallback(
    (f: Flag) => {
      if (!current) return
      setOverride((o) => ({ ...(o?.id === current.id ? o : {}), id: current.id, flag: f }))
      void window.picx.setFlag([current.id], f).then(() => setVersion((v) => v + 1))
    },
    [current]
  )

  /** Rotate/flip: saved edits, one at a time so quick presses all land. */
  const quickEdit = useCallback(
    (change: (p: EditParams) => EditParams) => {
      if (!current || !canEdit(current)) return
      const target = current
      edits.current = edits.current
        .then(() => applyQuickEdit(target, change))
        .catch((e) => setError(`The change couldn’t be saved. ${errorText(e)}`))
    },
    [current]
  )

  // The photos on either side load once this one is on screen.
  const near = list && pos >= 0 && (size || item?.kind === 'video') ? [list.get(pos + 1), list.get(pos - 1)] : []
  usePreload(near.filter((m) => m != null).filter(canEdit).map(photoUrl))

  /** An edited photo as it looks now; null when it has no edits. */
  const edited = useCallback(async (m: MediaItem, max: number | null) => {
    const saved = m.editVersion > 0 ? await window.picx.getEdits(m.id) : null
    return saved ? (await renderFullRes(m.id, normalizeEdits(saved.params), max)).bytes : null
  }, [])
  const copy = useCallback(async () => {
    if (!current || !canEdit(current)) return
    try {
      const png = await edited(current, COPY_MAX)
      if (png) await window.picx.copyPng(png)
      else await window.picx.copyMedia(current.id)
      showNote('Copied')
    } catch (e) {
      setError(`The photo couldn’t be copied. ${errorText(e)}`)
    }
  }, [current, edited, showNote])

  const print = useCallback(async () => {
    if (!current || !canEdit(current)) return
    try {
      const png = await edited(current, COPY_MAX)
      await printPicture(png ?? (await window.picx.printable(current.id)), png ? 'image/png' : 'image/jpeg')
    } catch (e) {
      setError(`The photo couldn’t be printed. ${errorText(e)}`)
    }
  }, [current, edited])
  const share = async (m: MediaItem): Promise<void> => {
    try {
      await window.picx.shareMedia(m.id, (await edited(m, null)) ?? undefined)
    } catch (e) {
      setError(`It couldn’t be shared. ${errorText(e)}`)
    }
  }

  // ── Live Photo ──
  const live = item?.kind === 'photo' && item.companionRoles.includes('live_video')
  const [liveId, setLiveId] = useState<number | null>(null)
  const livePlaying = live && liveId === item.id
  const toggleLive = useCallback(() => {
    if (!item || !live) return
    setView(FIT)
    setLiveId((id) => (id === item.id ? null : item.id))
  }, [item, live])

  // ── zoom ──
  const actual = size ? actualScale(size.natural, size.fitted) : 1
  const zoomAt = useCallback(
    (clientX: number | null, clientY: number | null, next: number): void => {
      const el = stage.current
      if (!el) return
      const r = el.getBoundingClientRect()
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
    if (!el || !item) return
    const fitted = Math.max(el.clientWidth, el.clientHeight)
    const shownOriginal = el.src.startsWith('picx://original/')
    const natural =
      shownOriginal || item.editVersion > 0 || !item.width || !item.height
        ? Math.max(el.naturalWidth, el.naturalHeight)
        : Math.max(item.width, item.height)
    setSize({ fitted, natural })
  }
  // Re-measure whenever the photo's laid-out size changes (window resize, strip shown, image decoded).
  // The zoom transform doesn't change the layout size, so this tracks "fit" only.
  useEffect(() => {
    const el = img.current
    if (!el) return
    const ro = new ResizeObserver(() => measure())
    ro.observe(el)
    return () => ro.disconnect()
  })

  // ── slideshow, full screen ──
  useEffect(() => {
    if (!playing) return
    const t = setTimeout(() => {
      if (pos < count - 1) show(pos + 1, true)
      else setPlaying(false)
    }, SLIDE_MS)
    return () => clearTimeout(t)
  }, [playing, pos, count, show])
  useEffect(() => {
    const on = (): void => setFullscreen(document.fullscreenElement === root.current)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void root.current?.requestFullscreen()
  }, [])

  const updateStrip = useCallback((patch: Partial<StripPrefs>) => {
    setStrip((s) => {
      const next = { ...s, ...patch }
      saveStripPrefs(next)
      return next
    })
  }, [])

  const askTrash = useCallback((m: MediaItem) => {
    setPlaying(false)
    setTrashing(m)
  }, [])
  const [videoTools, setVideoTools] = useState(false)
  useEffect(() => void window.picx.canEditVideo().then(setVideoTools), [])
  const editVideo = useCallback((m: MediaItem) => {
    setPlaying(false)
    video.current?.pause()
    useApp.setState({ editingVideo: m })
  }, [])
  const grabFrame = async (m: MediaItem): Promise<void> => {
    const v = video.current
    if (!v?.videoWidth) return
    try {
      const at = v.currentTime * 1000
      const r = await window.picx.saveFrame(m.id, await frameOf(v), at)
      showNote(`Saved ${r.path.split(/[\\/]/).pop()}`)
    } catch (e) {
      setError(`The frame couldn’t be saved. ${errorText(e)}`)
    }
  }
  const edit = useCallback(
    (m: MediaItem) => {
      setPlaying(false)
      openEditor(m)
    },
    [openEditor]
  )

  // ── trash ──
  const trashed = useCallback(
    (gone: MediaItem) => {
      // Show the next item (the previous one at the end of the folder); close when the folder is empty.
      const near = [list?.get(pos + 1), list?.get(pos - 1)].filter((m): m is MediaItem => !!m && m.id !== gone.id)
      const after = near[0]
      if (!after) return close()
      navSeq.current++
      want.current = after.id
      intended.current = after.id
      if (anchor === gone.id) setAnchor(after.id)
      else setReload((n) => n + 1)
    },
    [list, pos, anchor, close]
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || useApp.getState().editing || useApp.getState().editingVideo) return
      if (document.querySelector('dialog[open]')) return // the dialog handles its own keys
      if (isCopyKey(e)) {
        e.preventDefault()
        return void copy()
      }
      if (isPrintKey(e)) {
        e.preventDefault()
        return void print()
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (k === 'Escape') {
        if (playing) setPlaying(false)
        else if (document.fullscreenElement) void document.exitFullscreen()
        else close()
      } else if (k === 'ArrowRight') go(1)
      else if (k === 'ArrowLeft') go(-1)
      else if (/^[0-5]$/.test(k)) rate(Number(k))
      else if (k === 'p') flag('pick')
      else if (k === 'x') flag('reject')
      else if (k === 'u') flag('none')
      else if (k === 'i') setInfo((v) => !v)
      else if (k === 'e' && current && canEdit(current)) edit(current)
      else if (k === 'e' && current?.kind === 'video' && videoTools) editVideo(current)
      else if (k === 'r' && current && current.groupSize > 1) useApp.getState().reviewGroupOf(current)
      else if (k === 'g' && current) void useApp.getState().showFolderOf(current.id)
      else if (k === 's') updateStrip({ collapsed: !strip.collapsed })
      else if (k === 'f') toggleFullscreen()
      else if (k === 'l' && live) toggleLive()
      else if (item?.kind === 'photo' && (k === '+' || k === '=')) zoomAt(null, null, view.scale * ZOOM_STEP)
      else if (item?.kind === 'photo' && (k === '-' || k === '_')) zoomAt(null, null, view.scale / ZOOM_STEP)
      else if (item?.kind === 'photo' && k === 'z') toggleActual()
      else if (k === ']') quickEdit((p) => turnEdits(p, 1))
      else if (k === '[') quickEdit((p) => turnEdits(p, -1))
      else if ((k === 'Delete' || k === 'Backspace') && current) askTrash(current)
      else if (k === ' ' && video.current) {
        if (video.current.paused) void video.current.play()
        else video.current.pause()
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [videoTools, editVideo, copy, print, live, toggleLive, close, go, rate, flag, item, current, edit, askTrash, playing, strip.collapsed, updateStrip, toggleFullscreen, zoomAt, view.scale, toggleActual, quickEdit])

  const onWheel = (e: React.WheelEvent): void => {
    if (item?.kind !== 'photo') return
    zoomAt(e.clientX, e.clientY, view.scale * Math.exp(-e.deltaY * 0.0025))
  }

  const onDoubleClick = (e: React.MouseEvent): void => {
    if (item?.kind !== 'photo' || !img.current) return
    if (view.scale > 1) return setView(FIT)
    zoomAt(e.clientX, e.clientY, Math.max(2, actual))
  }

  if (!item) return <div className="viewer" data-testid="viewer" ref={root} />

  const photoSrc =
    useFallback ? `picx://preview/${item.id}?v=${item.editVersion}` : photoUrl(item)
  const photo = item.kind === 'photo' && item.thumbState !== 'unsupported' && item.thumbState !== 'failed'
  const editable = canEdit(item)

  return (
    <div className={`viewer ${fullscreen ? 'fullscreen' : ''}`} data-testid="viewer" ref={root}>
      <div className="viewer-bar">
        <button className="ghost" onClick={close} title="Close (Esc)">
          ✕
        </button>
        <span className="name">{item.name}</span>
        <span className="pos">{pos >= 0 ? `${pos + 1} / ${count.toLocaleString()}` : ''}</span>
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
          <button className="ghost" aria-label="Rotate left" title="Rotate left ([)" disabled={!editable} onClick={() => quickEdit((p) => turnEdits(p, -1))}>
            ⟲
          </button>
          <button className="ghost" aria-label="Rotate right" title="Rotate right (])" disabled={!editable} onClick={() => quickEdit((p) => turnEdits(p, 1))}>
            ⟳
          </button>
          <button className="ghost" aria-label="Flip horizontal" title="Flip horizontal" disabled={!editable} onClick={() => quickEdit(mirrorEdits)}>
            ⇋
          </button>
          <button className={`ghost ${playing ? 'active' : ''}`} aria-label="Slideshow" title="Slideshow (Esc stops)" onClick={() => setPlaying((v) => !v)}>
            ▶
          </button>
          <button className={`ghost ${fullscreen ? 'active' : ''}`} aria-label="Full screen" title="Full screen (F)" onClick={toggleFullscreen}>
            ⛶
          </button>
        </span>
        <span className="stars-edit">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} className={`ghost star ${n <= item.rating ? 'on' : ''}`} onClick={() => rate(n === item.rating ? 0 : n)}>
              ★
            </button>
          ))}
        </span>
        <button className={`ghost ${item.flag === 'pick' ? 'pick-on' : ''}`} onClick={() => flag(item.flag === 'pick' ? 'none' : 'pick')} title="Pick (P)">
          ⚑
        </button>
        <button className={`ghost ${item.flag === 'reject' ? 'reject-on' : ''}`} onClick={() => flag(item.flag === 'reject' ? 'none' : 'reject')} aria-label="Reject" title="Reject (X)">
          ✕<span className="lbl"> Reject</span>
        </button>
        {item.groupSize > 1 && (
          <button
            className="ghost"
            aria-label="Review group"
            title="Review this photo’s group of similar photos (R)"
            disabled={!current}
            onClick={() => current && useApp.getState().reviewGroupOf(current)}
          >
            ▣<span className="lbl"> Group</span>
          </button>
        )}
        {(collectionId != null || personId != null) && current && inCollection === current.id && (
          <button
            className="ghost"
            aria-label={personId != null ? 'Not this person' : 'Not in this collection'}
            title={`Take out of ${personId != null ? 'this person’s photos' : 'this collection'}; the photo stays in your library`}
            onClick={() => {
              setInCollection(null)
              if (personId != null) void window.picx.excludeFromPerson(personId, [current.id], grouping)
              else void window.picx.excludeFromCollection(collectionId!, [current.id], grouping)
            }}
          >
            ⊘<span className="lbl"> {personId != null ? 'Not this person' : 'Not in collection'}</span>
          </button>
        )}
        <button className="ghost" aria-label="Copy" title="Copy the photo" disabled={!current || !editable} onClick={() => void copy()}>
          ⧉
        </button>
        <button className="ghost" aria-label="Show folder" title="Show this photo’s folder (G)" disabled={!current} onClick={() => current && void useApp.getState().showFolderOf(current.id)}>
          📁<span className="lbl"> Folder</span>
        </button>
        <button className="ghost" aria-label={`Show in ${FILE_MANAGER}`} title={`Show this file in ${FILE_MANAGER}`} disabled={!current} onClick={() => current && void window.picx.revealInFolder(current.id)}>
          ↗
        </button>
        <button className="ghost delete-btn" aria-label="Delete" title="Move to trash (Delete)" disabled={!current} onClick={() => current && askTrash(current)}>
          🗑<span className="lbl"> Delete</span>
        </button>
        {editable && (
          <button className="ghost" disabled={!current} onClick={() => current && edit(current)} title="Edit (E)" data-testid="edit">
            Edit
          </button>
        )}
        {item.kind === 'video' && videoTools && (
          <button className="ghost" disabled={!current} onClick={() => current && editVideo(current)} title="Trim, rotate or mute (E)" data-testid="edit-video">
            Edit
          </button>
        )}
        <button className={`ghost ${info ? 'active' : ''}`} onClick={() => setInfo((v) => !v)} title="Info (I)">
          ⓘ
        </button>
        <EditActions
          ids={current ? [current.id] : []}
          note={showNote}
          extra={[
            ...(item.kind === 'video' ? [{ label: 'Save this frame as a photo', disabled: !current, onClick: () => current && void grabFrame(current) }] : []),
            { label: 'Print…', disabled: !current || !editable, onClick: () => void print() },
            ...(currentPlatform() === 'darwin' ? [{ label: 'Share…', disabled: !current, onClick: () => current && void share(current) }] : [])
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
          {strips && count > 0 && (
            <FolderStrip
              pages={strips}
              count={count}
              current={pos}
              dock={strip.dock}
              collapsed={strip.collapsed}
              size={strip.size}
              onSize={(size) => updateStrip({ size })}
              version={loaded}
              onPick={(i) => show(i)}
              onDock={(dock) => updateStrip({ dock })}
              onToggle={() => updateStrip({ collapsed: !strip.collapsed })}
            />
          )}
          <div
            ref={stage}
            className={`stage ${view.scale > 1 ? 'zoomed' : ''}`}
            onWheel={onWheel}
            onDoubleClick={onDoubleClick}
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
              <VideoPlayer key={item.id} ref={video} src={`picx://original/${item.id}`} openElsewhere={() => void window.picx.openExternal(item.id)} />
            ) : !photo ? (
              <div className="viewer-msg">
                <p>{item.thumbState === 'unsupported' ? 'This computer can’t decode this image format.' : 'This file couldn’t be read.'}</p>
                <button onClick={() => window.picx.openExternal(item.id)}>Open in another app</button>
              </div>
            ) : (
              <img
                ref={img}
                key={`${item.id}-${item.editVersion}`}
                src={photoSrc}
                alt={item.name}
                draggable={false}
                onLoad={measure}
                onError={() => setUseFallback(true)}
                style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
              />
            )}
            {live && (
              <LivePhoto
                src={`picx://live/${item.id}`}
                playing={livePlaying}
                onPlay={toggleLive}
                onDone={(failed) => {
                  setLiveId(null)
                  if (failed) showNote('This Live Photo can’t be played here.')
                }}
              />
            )}
            {note && (
              <div className="viewer-note" role="status">
                {note}
              </div>
            )}
            {pos > 0 && (
              <button className="nav-arrow left" onClick={() => go(-1)}>
                ‹
              </button>
            )}
            {pos >= 0 && pos < count - 1 && (
              <button className="nav-arrow right" onClick={() => go(1)}>
                ›
              </button>
            )}
          </div>
        </div>
        {info && <InfoPanel id={item.id} version={version} />}
      </div>
      {trashing && (
        <TrashDialog
          ids={[trashing.id]}
          title={`Move “${trashing.name}” to the trash?`}
          onDone={(r) => {
            const gone = trashing
            setTrashing(null)
            if (r?.trashed.includes(gone.id)) trashed(gone)
          }}
        />
      )}
    </div>
  )
}
