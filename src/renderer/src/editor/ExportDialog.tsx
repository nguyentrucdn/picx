import { useEffect, useRef, useState } from 'react'
import { DEFAULT_EDITS, normalizeEdits, type EditParams } from '@shared/edits'
import type { ExportFormat, MediaItem, Watermark } from '@shared/types'
import { errorText } from '../store'
import { exportOne, manyNotesText, NOTE_TEXT, type ExportNote } from './exportOne'
import { loadWatermarkLogo } from './watermark'
import { useStyleModels } from './useStyleModels'
import { sizeText } from './aiParts'

const SIZES: { label: string; value: number | null }[] = [
  { label: 'Original', value: null },
  { label: 'Long edge 4096 px', value: 4096 },
  { label: 'Long edge 2048 px', value: 2048 },
  { label: 'Long edge 1600 px', value: 1600 }
]
const DEFAULT_QUALITY: Record<ExportFormat, number> = { jpeg: 92, png: 100, webp: 90 }

type Done =
  | { many: false; path: string; note: string | null }
  | {
      many: true
      count: number
      failed: number
      error: string | null
      notes: string[]
      path: string | null
    }

export function ExportDialog(props: {
  /** The photos to export; one in the editor. */
  items: MediaItem[]
  /** The editor's edits (unsaved ones included); otherwise each photo's saved edits. */
  params?: EditParams
  /** Width ÷ height of the finished picture, when there is one photo. */
  aspect?: number
  /** What was left out of the selection, said as a sentence ("1 video is left out"). */
  leftOut?: string | null
  onClose(): void
}): React.JSX.Element {
  const aspect = props.aspect ?? 1
  const many = props.items.length > 1
  /** The finished picture's shape is known (the editor's): only then can a height be typed. */
  const shaped = !many && props.aspect != null
  const ref = useRef<HTMLDialogElement>(null)
  const [format, setFormat] = useState<ExportFormat>('jpeg')
  const [size, setSize] = useState<number | null>(null)
  /** "Exact…": the width the user typed; the height follows the picture's shape. */
  const [exact, setExact] = useState<{ w: number } | null>(null)
  const exactH = exact ? Math.max(1, Math.round(exact.w / aspect)) : 0
  const [quality, setQuality] = useState(DEFAULT_QUALITY.jpeg)
  const [dir, setDir] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const stop = useRef(false)
  const [enlarge, setEnlarge] = useState<1 | 2 | 4>(1)
  const models = useStyleModels()
  const bigModel =
    models.find(
      (m) => m.listed && m.supported && m.entry.use === 'upscale' && m.state.kind === 'ready'
    ) ??
    models.find((m) => m.listed && m.supported && m.entry.use === 'upscale') ??
    null
  const canEnlarge = bigModel?.state.kind === 'ready'
  const [marks, setMarks] = useState<Watermark[]>([])
  const [mark, setMark] = useState<string>('')

  useEffect(() => {
    ref.current?.showModal()
    let alive = true
    void Promise.all([window.picx.listWatermarks(), window.picx.getExportWatermark()]).then(
      ([l, chosen]) => {
        if (!alive) return
        setMarks(l)
        setMark(chosen ?? '')
      }
    )
    return () => {
      alive = false
    }
  }, [])

  const run = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    stop.current = false
    const watermark = marks.find((w) => w.name === mark) ?? null
    void window.picx.setExportWatermark(watermark?.name ?? null)
    const logo = watermark ? await loadWatermarkLogo(watermark) : null
    const opts = {
      format,
      quality,
      size: exact ? { width: exact.w } : size ? { longEdge: size } : null,
      enlarge: canEnlarge ? enlarge : 1,
      dir,
      watermark
    } as const
    const paramsOf = async (item: MediaItem): Promise<EditParams> =>
      props.params ?? normalizeEdits((await window.picx.getEdits(item.id))?.params ?? DEFAULT_EDITS)
    try {
      if (!many) {
        const item = props.items[0]
        const out = await exportOne(item, await paramsOf(item), opts, logo)
        setDone({
          many: false,
          path: out.path,
          note: out.notes.map((n) => NOTE_TEXT[n]).join(' ') || null
        })
        return
      }
      // One after another; a photo that fails is counted and the rest go on.
      const r = { count: 0, failed: 0, error: null as string | null, path: null as string | null }
      const counts: Partial<Record<ExportNote, number>> = {}
      for (const [i, item] of props.items.entries()) {
        if (stop.current) break
        setProgress({ done: i, total: props.items.length })
        try {
          const out = await exportOne(item, await paramsOf(item), opts, logo)
          r.count++
          r.path = out.path
          for (const n of new Set(out.notes)) counts[n] = (counts[n] ?? 0) + 1
        } catch (err) {
          r.failed++
          r.error ??= errorText(err)
        }
      }
      setDone({ many: true, ...r, notes: manyNotesText(counts) })
    } catch (err) {
      setError(errorText(err))
    } finally {
      logo?.close()
      setProgress(null)
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={ref}
      className="confirm export-dialog"
      onCancel={(e) => (busy ? e.preventDefault() : props.onClose())}
      data-testid="export-dialog"
    >
      <h3 style={{ margin: 0 }}>{many ? `Export ${props.items.length} photos` : 'Export photo'}</h3>
      {props.leftOut && !done && <p className="muted">{props.leftOut}</p>}
      {done?.many ? (
        <>
          <p data-testid="export-done">
            {done.count} {done.count === 1 ? 'photo' : 'photos'} exported
          </p>
          {done.notes.map((n) => (
            <p key={n} className="note" data-testid="export-note">
              {n}
            </p>
          ))}
          {done.failed > 0 && (
            <p className="error" data-testid="export-error">
              {done.failed} couldn’t be exported. {done.error}
            </p>
          )}
          <div className="actions">
            {done.path && dir && (
              <button onClick={() => window.picx.revealExport(done.path!)}>Show in folder</button>
            )}
            <button className="primary" onClick={props.onClose}>
              Close
            </button>
          </div>
        </>
      ) : progress ? (
        <>
          <p data-testid="batch-progress">
            {progress.done + 1} of {progress.total}
          </p>
          <progress max={progress.total} value={progress.done} />
          <div className="actions">
            <button onClick={() => (stop.current = true)}>Stop</button>
          </div>
        </>
      ) : done ? (
        <>
          <p data-testid="export-done">Saved as {done.path.split(/[\\/]/).pop()}</p>
          {done.note && (
            <p className="note" data-testid="export-note">
              {done.note}
            </p>
          )}
          <div className="actions">
            <button onClick={() => window.picx.revealExport(done.path)}>Show in folder</button>
            <button className="primary" onClick={props.onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <>
          <label className="field">
            Format
            <select
              data-testid="export-format"
              value={format}
              onChange={(e) => {
                const f = e.target.value as ExportFormat
                setFormat(f)
                setQuality(DEFAULT_QUALITY[f])
              }}
            >
              <option value="jpeg">JPEG</option>
              <option value="png">PNG</option>
              <option value="webp">WebP</option>
            </select>
          </label>
          {bigModel && (
            <div className="field">
              <label>
                Enlarge{' '}
                <select
                  data-testid="export-enlarge"
                  value={canEnlarge ? enlarge : 1}
                  disabled={!canEnlarge}
                  onChange={(e) => setEnlarge(Number(e.target.value) as 1 | 2 | 4)}
                >
                  <option value="1">None</option>
                  <option value="2">2× (sharp)</option>
                  <option value="4">4× (sharp)</option>
                </select>
              </label>
              {!canEnlarge && (
                <button
                  className="ghost small ai-parts"
                  data-testid="export-enlarge-download"
                  disabled={bigModel.state.kind === 'downloading'}
                  title={`Needs ${bigModel.entry.name} (${sizeText(bigModel.entry.bytes)}, ${bigModel.entry.licence})`}
                  onClick={() => void window.picx.addModel(bigModel.entry.id)}
                >
                  Download
                  <span className="badge">
                    {bigModel.state.kind === 'downloading'
                      ? `${Math.round(bigModel.state.fraction * 100)} %`
                      : `↓ ${sizeText(bigModel.entry.bytes)}`}
                  </span>
                </button>
              )}
              {canEnlarge && enlarge > 1 && (
                <span className="muted small-note">Takes a while for big photos.</span>
              )}
            </div>
          )}
          <label className="field">
            Watermark
            <select
              data-testid="export-watermark"
              value={mark}
              onChange={(e) => setMark(e.target.value)}
            >
              <option value="">None</option>
              {marks.map((w) => (
                <option key={w.name} value={w.name}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Size
            <select
              data-testid="export-size"
              value={exact ? 'exact' : (size ?? '')}
              onChange={(e) => {
                if (e.target.value === 'exact') return setExact({ w: 1600 })
                setExact(null)
                setSize(e.target.value ? Number(e.target.value) : null)
              }}
            >
              {SIZES.map((s) => (
                <option key={s.label} value={s.value ?? ''}>
                  {s.label}
                </option>
              ))}
              <option value="exact">Exact…</option>
            </select>
          </label>
          {exact && (
            <div className="field exact-size">
              <label>
                Width
                <input
                  type="number"
                  min={1}
                  max={16384}
                  value={exact.w}
                  onChange={(e) =>
                    setExact({ w: Math.max(1, Math.min(16384, Number(e.target.value) || 1)) })
                  }
                />
              </label>
              {shaped && <span>×</span>}
              {shaped && (
                <label>
                  Height
                  <input
                    type="number"
                    min={1}
                    max={16384}
                    value={exactH}
                    onChange={(e) =>
                      setExact({
                        w: Math.max(
                          1,
                          Math.round(Math.max(1, Number(e.target.value) || 1) * aspect)
                        )
                      })
                    }
                  />
                </label>
              )}
              <small className="muted">
                {many
                  ? 'px wide; the height follows each photo’s shape; never larger than the original'
                  : shaped
                    ? 'px; never larger than the original'
                    : 'px wide; the height follows the photo’s shape; never larger than the original'}
              </small>
            </div>
          )}
          {format !== 'png' && (
            <label className="field">
              Quality {quality}
              <input
                type="range"
                min={50}
                max={100}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
              />
            </label>
          )}
          <div className="field">
            Save to
            <span className="dest" title={dir ?? undefined}>
              {dir ?? (many ? 'Next to each original' : 'Next to the original')}
            </span>
            <button
              onClick={async () => {
                const d = await window.picx.chooseExportFolder()
                if (d) setDir(d)
              }}
            >
              Choose…
            </button>
          </div>
          {error && (
            <div className="error" data-testid="export-error">
              {error}
            </div>
          )}
          <div className="actions">
            <button onClick={props.onClose} disabled={busy}>
              Cancel
            </button>
            <button className="primary" onClick={run} disabled={busy} data-testid="export-go">
              {busy ? 'Exporting…' : 'Export'}
            </button>
          </div>
        </>
      )}
    </dialog>
  )
}
