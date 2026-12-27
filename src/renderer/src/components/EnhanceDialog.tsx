import { useEffect, useRef, useState } from 'react'
import { withLook, type EditParams } from '@shared/edits'
import { enhancePlan, isMonochrome, MODEL_FOR, type EnhanceFix } from '@shared/enhance'
import type { ModelInfo } from '@shared/models'
import { autoLookOf } from '../editor/auto'
import { batchEdit } from '../editor/batch'
import { loadBitmap } from '../editor/Editor'
import { DownloadRow } from '../editor/ModelGate'
import { useStyleModels } from '../editor/useStyleModels'

const FIXES: { fix: EnhanceFix; label: string; what: string }[] = [
  { fix: 'light', label: 'Light and colour', what: 'Brightness, contrast and colour, as Auto-fix' },
  { fix: 'shake', label: 'Fix shake', what: 'Sharpens photos blurred by a moving hand' },
  { fix: 'faces', label: 'Restore faces', what: 'Sharpens faces; only photos with faces' },
  { fix: 'haze', label: 'Clear haze', what: 'Clears mist, most far away' },
  { fix: 'colour', label: 'Colourise', what: 'Colours black-and-white photos; only those' }
]
const photos = (n: number): string => `${n} ${n === 1 ? 'photo' : 'photos'}`

/** The model an AI fix needs: the ready one, else one to download, else none listed. */
function modelFor(models: ModelInfo[], fix: EnhanceFix): ModelInfo | null {
  if (fix === 'light') return null
  const fit = models.filter((m) => m.listed && m.supported && m.entry.use === MODEL_FOR[fix])
  return fit.find((m) => m.state.kind === 'ready') ?? fit[0] ?? null
}

/** Auto-enhance a selection's photos with the chosen fixes, each only where it fits. */
export function EnhanceDialog(props: { ids: number[]; onClose(): void }): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const models = useStyleModels()
  const [fixes, setFixes] = useState<Set<EnhanceFix>>(new Set(['light']))
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [report, setReport] = useState<string[] | null>(null)
  const stop = useRef(false)
  useEffect(() => ref.current?.showModal(), [])

  const needs = [...fixes]
    .map((f) => ({ fix: f, model: modelFor(models, f) }))
    .filter((x) => x.fix !== 'light')
  const ready = fixes.size > 0 && needs.every((x) => x.model?.state.kind === 'ready')

  const start = async (): Promise<void> => {
    stop.current = false
    const skips: Partial<Record<EnhanceFix, number>> = {}
    const change = async (p: EditParams, id: number): Promise<EditParams | null> => {
      const b = await loadBitmap(`picx://preview/${id}?edited=0&enhance=${Date.now()}`, 400)
      try {
        let mono = false
        if (fixes.has('colour')) {
          const s = Math.min(1, 200 / Math.max(b.width, b.height))
          const c = new OffscreenCanvas(
            Math.max(1, Math.round(b.width * s)),
            Math.max(1, Math.round(b.height * s))
          )
          const ctx = c.getContext('2d', { willReadFrequently: true })!
          ctx.drawImage(b, 0, 0, c.width, c.height)
          mono = isMonochrome(ctx.getImageData(0, 0, c.width, c.height).data)
        }
        const faces = fixes.has('faces')
          ? (await window.picx.findFaces(String(id), true)).length > 0
          : false
        const plan = enhancePlan(fixes, { faces, mono })
        for (const f of plan.skipped) skips[f] = (skips[f] ?? 0) + 1
        if (!plan.light && !Object.keys(plan.set).length) return null
        return { ...(plan.light ? withLook(p, autoLookOf(b)) : p), ...plan.set }
      } finally {
        b.close()
      }
    }
    const r = await batchEdit(
      props.ids,
      { kind: 'change', label: 'Auto-enhance', change },
      (done) => {
        setProgress({ done, total: props.ids.length })
        return !stop.current
      }
    )
    setProgress(null)
    const lines = [`${photos(r.done)} changed.`]
    if (skips.faces) lines.push(`Restore faces skipped on ${photos(skips.faces)} without faces.`)
    if (skips.colour)
      lines.push(
        `Colourise skipped on ${skips.colour} colour ${skips.colour === 1 ? 'photo' : 'photos'}.`
      )
    if (r.failed) lines.push(`${photos(r.failed)} couldn’t be changed.`)
    setReport(lines)
  }

  return (
    <dialog
      ref={ref}
      className="confirm enhance-dialog"
      data-testid="enhance-dialog"
      onCancel={(e) => (progress ? e.preventDefault() : props.onClose())}
    >
      <h3 style={{ margin: 0 }}>Auto-enhance {photos(props.ids.length)}</h3>
      {report ? (
        <>
          {report.map((l) => (
            <p key={l}>{l}</p>
          ))}
          <div className="actions">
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
      ) : (
        <>
          {FIXES.map(({ fix, label, what }) => {
            const m = modelFor(models, fix)
            return (
              <div key={fix} className="enhance-fix">
                <label className="setting">
                  <input
                    type="checkbox"
                    checked={fixes.has(fix)}
                    disabled={fix !== 'light' && !m}
                    onChange={(e) => {
                      const next = new Set(fixes)
                      if (e.target.checked) next.add(fix)
                      else next.delete(fix)
                      setFixes(next)
                    }}
                  />
                  <span>
                    {label}
                    <small>{fix !== 'light' && !m ? 'Not available on this computer' : what}</small>
                  </span>
                </label>
                {fixes.has(fix) && m && m.state.kind !== 'ready' && (
                  <DownloadRow
                    model={m}
                    what={`Needs ${m.entry.name}`}
                    testId={`enhance-download-${fix}`}
                  />
                )}
              </div>
            )
          })}
          <p className="muted">Other edits stay. Takes a while: each photo is worked on in turn.</p>
          <div className="actions">
            <button onClick={props.onClose}>Cancel</button>
            <button className="primary" disabled={!ready} onClick={() => void start()}>
              Start
            </button>
          </div>
        </>
      )}
    </dialog>
  )
}
