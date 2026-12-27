import { useEffect, useRef, useState } from 'react'
import { DEFAULT_WATERMARK, type Watermark, type WatermarkPlace } from '@shared/types'
import { drawWatermark, loadWatermarkLogo } from '../editor/watermark'
import { errorText } from '../store'
import { Confirm } from './Confirm'

const PLACES: { value: WatermarkPlace; label: string }[] = [
  { value: 'bottom-right', label: 'Bottom right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'top-left', label: 'Top left' },
  { value: 'centre', label: 'Centre' }
]
/** Two shapes of photo, to judge size and margin on. */
const PREVIEWS = [
  { w: 240, h: 160 },
  { w: 120, h: 180 }
]

/** Settings › Watermarks: the named marks offered when exporting. */
export function WatermarksSettings(): React.JSX.Element {
  const [list, setList] = useState<Watermark[]>([])
  const [draft, setDraft] = useState<{ wm: Watermark; was: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  useEffect(() => {
    void window.picx.listWatermarks().then(setList)
  }, [])

  const save = async (next: Watermark[]): Promise<void> => {
    try {
      setList(await window.picx.saveWatermarks(next))
      setDraft(null)
      setError(null)
    } catch (err) {
      setError(errorText(err))
    }
  }
  const submit = (): void => {
    if (!draft) return
    const wm = { ...draft.wm, name: draft.wm.name.trim() }
    const others = list.filter((w) => w.name !== draft.was)
    if (!wm.name) return setError('Give it a name.')
    if (others.some((w) => w.name.toLowerCase() === wm.name.toLowerCase()))
      return setError(`There is already a watermark called ${wm.name}.`)
    if (wm.kind === 'text' && !wm.text.trim()) return setError('Type the text to stamp.')
    if (wm.kind === 'logo' && !wm.logo) return setError('Choose a logo.')
    const at = list.findIndex((w) => w.name === draft.was)
    void save(at < 0 ? [...list, wm] : list.map((w, i) => (i === at ? wm : w)))
  }

  return (
    <section data-testid="watermarks">
      <h2>Watermarks</h2>
      <p className="muted">
        Stamped on photos when you export them, never on the photos in your library.
      </p>
      {list.length > 0 && (
        <ul className="watermark-list">
          {list.map((w) => (
            <li key={w.name}>
              <span data-testid="watermark-row">
                {w.name} · {w.kind === 'logo' ? 'Logo' : 'Text'}
              </span>
              {!draft && (
                <>
                  <button
                    className="ghost small"
                    aria-label={`Edit ${w.name}`}
                    onClick={() => (setError(null), setDraft({ wm: w, was: w.name }))}
                  >
                    Edit
                  </button>
                  <button
                    className="ghost small"
                    aria-label={`Delete ${w.name}`}
                    onClick={() => setDeleting(w.name)}
                  >
                    Delete
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {draft ? (
        <WatermarkForm
          wm={draft.wm}
          error={error}
          onChange={(wm) => setDraft({ ...draft, wm })}
          onSave={submit}
          onCancel={() => (setDraft(null), setError(null))}
        />
      ) : (
        <button
          onClick={() => (
            setError(null),
            setDraft({ wm: { ...DEFAULT_WATERMARK, name: '' }, was: null })
          )}
        >
          Add watermark
        </button>
      )}
      {deleting && (
        <Confirm
          title={`Delete the watermark ${deleting}?`}
          confirmLabel="Delete"
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const name = deleting
            setDeleting(null)
            void save(list.filter((w) => w.name !== name))
          }}
        >
          <p>Photos you already exported keep it.</p>
        </Confirm>
      )}
    </section>
  )
}

function WatermarkForm(props: {
  wm: Watermark
  error: string | null
  onChange(wm: Watermark): void
  onSave(): void
  onCancel(): void
}): React.JSX.Element {
  const { wm } = props
  const set = (patch: Partial<Watermark>): void => props.onChange({ ...wm, ...patch })
  const num = (
    key: 'size' | 'margin' | 'opacity',
    label: string,
    min: number,
    max: number
  ): React.JSX.Element => (
    <NumberField
      label={label}
      value={wm[key]}
      min={min}
      max={max}
      onChange={(v) => set({ [key]: v })}
    />
  )
  return (
    <div className="watermark-form">
      <label className="field">
        Name
        <input value={wm.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="field">
        Kind
        <select
          value={wm.kind}
          onChange={(e) => set({ kind: e.target.value as Watermark['kind'] })}
        >
          <option value="text">Text</option>
          <option value="logo">Logo</option>
        </select>
      </label>
      {wm.kind === 'text' ? (
        <>
          <label className="field">
            Text
            <input
              value={wm.text}
              maxLength={200}
              placeholder="© 2026 Your name"
              onChange={(e) => set({ text: e.target.value })}
            />
          </label>
          <label className="field">
            Colour
            <select
              value={wm.colour}
              onChange={(e) => set({ colour: e.target.value as Watermark['colour'] })}
            >
              <option value="white">White</option>
              <option value="black">Black</option>
            </select>
          </label>
        </>
      ) : (
        <div className="field">
          Logo
          {wm.logo && (
            <span className="muted" data-testid="watermark-logo-chosen">
              Chosen
            </span>
          )}
          <button
            onClick={async () => {
              const hash = await window.picx.chooseWatermarkLogo()
              if (hash) set({ logo: hash })
            }}
          >
            Choose logo…
          </button>
        </div>
      )}
      <label className="field">
        Place
        <select value={wm.place} onChange={(e) => set({ place: e.target.value as WatermarkPlace })}>
          {PLACES.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {num('size', 'Size (% of the width)', 2, 80)}
      {num('margin', 'Margin (%)', 0, 20)}
      {num('opacity', 'Opacity', 5, 100)}
      <Preview wm={wm} />
      {props.error && <div className="error">{props.error}</div>}
      <div className="actions">
        <button onClick={props.onCancel}>Cancel</button>
        <button className="primary" onClick={props.onSave}>
          Save
        </button>
      </div>
    </div>
  )
}

/** The mark on two grey photos, drawn as an export draws it. */
function Preview(props: { wm: Watermark }): React.JSX.Element {
  const refs = useRef<(HTMLCanvasElement | null)[]>([])
  const [logo, setLogo] = useState<ImageBitmap | null>(null)
  const logoKey = props.wm.kind === 'logo' ? props.wm.logo : null
  useEffect(() => {
    let alive = true
    let got: ImageBitmap | null = null
    void loadWatermarkLogo({ ...props.wm, kind: 'logo', logo: logoKey }).then((b) => {
      got = b
      if (alive) setLogo(b)
      else b?.close()
    })
    return () => {
      alive = false
      got?.close()
      setLogo(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logoKey])
  useEffect(() => {
    PREVIEWS.forEach((p, i) => {
      const ctx = refs.current[i]?.getContext('2d')
      if (!ctx) return
      ctx.fillStyle = '#808080'
      ctx.fillRect(0, 0, p.w, p.h)
      drawWatermark(ctx, p.w, p.h, props.wm, logo)
    })
  }, [props.wm, logo])
  return (
    <div className="watermark-preview">
      {PREVIEWS.map((p, i) => (
        <canvas
          key={i}
          data-testid="watermark-preview"
          width={p.w}
          height={p.h}
          ref={(el) => {
            refs.current[i] = el
          }}
        />
      ))}
    </div>
  )
}

/** A number that can be cleared and retyped: kept as typed, clamped into min–max when it is a number, tidied on leaving. */
function NumberField(props: {
  label: string
  value: number
  min: number
  max: number
  onChange(v: number): void
}): React.JSX.Element {
  const [text, setText] = useState<string | null>(null)
  const clamp = (v: number): number => Math.min(props.max, Math.max(props.min, v))
  return (
    <label className="field">
      {props.label}
      <input
        type="number"
        min={props.min}
        max={props.max}
        value={text ?? String(props.value)}
        onChange={(e) => {
          setText(e.target.value)
          const v = Number(e.target.value)
          if (e.target.value.trim() !== '' && Number.isFinite(v)) props.onChange(clamp(v))
        }}
        onBlur={() => setText(null)}
      />
    </label>
  )
}
