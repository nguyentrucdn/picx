import { useEffect, useRef, useState } from 'react'
import type { EditParams } from '@shared/edits'
import type { ExportFormat, MediaItem } from '@shared/types'
import { errorText } from '../store'
import { renderFullRes } from './exportImage'

const SIZES: { label: string; value: number | null }[] = [
  { label: 'Original', value: null },
  { label: 'Long edge 4096 px', value: 4096 },
  { label: 'Long edge 2048 px', value: 2048 }
]
const DEFAULT_QUALITY: Record<ExportFormat, number> = { jpeg: 92, png: 100, webp: 90 }

export function ExportDialog(props: {
  item: MediaItem
  params: EditParams
  /** Width ÷ height of the finished picture. */
  aspect: number
  onClose(): void
}): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const [format, setFormat] = useState<ExportFormat>('jpeg')
  const [size, setSize] = useState<number | null>(null)
  /** "Exact…": the width the user typed; the height follows the picture's shape. */
  const [exact, setExact] = useState<{ w: number } | null>(null)
  const exactH = exact ? Math.max(1, Math.round(exact.w / props.aspect)) : 0
  const [quality, setQuality] = useState(DEFAULT_QUALITY.jpeg)
  const [dir, setDir] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ path: string; note: string | null } | null>(null)

  useEffect(() => {
    ref.current?.showModal()
  }, [])

  const run = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const r = await renderFullRes(
        props.item.id,
        props.params,
        exact ? Math.max(exact.w, exactH) : size
      )
      const out = await window.picx.exportImage(props.item.id, r.bytes, { format, quality, dir })
      setDone({
        path: out.path,
        note: r.downscaled
          ? `Exported at ${r.limit} px — the largest size this computer’s graphics can process.`
          : null
      })
    } catch (err) {
      setError(errorText(err))
    } finally {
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
      <h3 style={{ margin: 0 }}>Export photo</h3>
      {done ? (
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
              <span>×</span>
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
                        Math.round(Math.max(1, Number(e.target.value) || 1) * props.aspect)
                      )
                    })
                  }
                />
              </label>
              <small className="muted">px; never larger than the original</small>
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
              {dir ?? 'Next to the original'}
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
