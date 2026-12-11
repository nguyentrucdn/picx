import { useState } from 'react'
import {
  AREA_ADJUST,
  AREA_RANGES,
  MAX_AREAS,
  MAX_TAPS,
  type Area,
  type AreaAdjust,
  type EditParams
} from '@shared/edits'
import { partsOf, type ModelInfo } from '@shared/models'
import { RangeSlider } from './HueMixer'
import { newArea, type BrushState, type DEPTH_BANDS } from './areas'
import { MAIN_PARTS, maskModels, modelFor, sizeText } from './aiParts'
import { VideoPicker } from './VideoPicker'

/** What a background (or subject) can be replaced with. */
const REPLACE: [string, string][] = [
  ['White', '#ffffff'],
  ['Black', '#000000'],
  ['Grey', '#808080'],
  ['Green', '#00b140'],
  ['Blue', '#0047bb'],
  ['Transparent', 'transparent']
]

/** Colours to recolour with. */
const RECOLOURS: [string, string][] = [
  ['Red', '#d62828'],
  ['Orange', '#f77f00'],
  ['Yellow', '#fcbf49'],
  ['Green', '#2a9d50'],
  ['Teal', '#14919b'],
  ['Blue', '#1d4ed8'],
  ['Purple', '#7b2cbf'],
  ['Pink', '#ff5d8f'],
  ['Brown', '#7f5539'],
  ['Black', '#1a1a1a'],
  ['White', '#f5f5f5']
]

const LABELS: Record<AreaAdjust, string> = {
  exposure: 'Exposure',
  contrast: 'Contrast',
  highlights: 'Highlights',
  shadows: 'Shadows',
  temperature: 'Temperature',
  tint: 'Tint',
  saturation: 'Saturation',
  clarity: 'Clarity',
  smooth: 'Smoothing'
}
const KIND_NAME = { gradient: 'Gradient', radial: 'Radial', brush: 'Brush' } as const

export function AreasPanel(props: {
  params: EditParams
  selected: string | null
  onSelect(id: string | null): void
  brush: BrushState
  onBrush(b: BrushState): void
  showOverlay: boolean
  onShowOverlay(v: boolean): void
  onChange(p: EditParams, key?: string): void
  onCommit(): void
  models: ModelInfo[]
  /** AI areas whose part is being found, or can't be (its model is missing). */
  aiState: Record<string, 'finding' | 'missing' | 'error'>
  /** Tap to select areas: which of the three candidates is shown (0 smallest). */
  picks: Record<string, number>
}): React.JSX.Element {
  const { params, selected } = props
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [choosingPhoto, setChoosingPhoto] = useState(false)
  const area = params.areas.find((a) => a.id === selected) ?? null
  const setArea = (a: Area, key?: string): void =>
    props.onChange({ ...params, areas: params.areas.map((x) => (x.id === a.id ? a : x)) }, key)
  const add = (kind: Area['kind']): void => {
    const a = newArea(kind, params.areas)
    props.onChange({ ...params, areas: [...params.areas, a] })
    props.onSelect(a.id)
    props.onBrush({ ...props.brush, mode: kind === 'brush' ? 'add' : null })
  }
  const full = params.areas.length >= MAX_AREAS
  const addAi = (model: ModelInfo, part: { id: string; name: string }): void => {
    // without its model the area is there at once; its part is found when the download is done
    if (model.state.kind !== 'ready' && model.state.kind !== 'downloading')
      void window.picx.addModel(model.entry.id)
    const a = newArea('ai', params.areas, {
      model: model.entry.id,
      parts: [part.id],
      name: part.name
    })
    props.onChange({ ...params, areas: [...params.areas, a] })
    props.onSelect(a.id)
    props.onBrush({ ...props.brush, mode: null })
  }
  const ready = (use: string): ModelInfo | null =>
    props.models.find(
      (m) => m.listed && m.supported && m.entry.use === use && m.state.kind === 'ready'
    ) ??
    props.models.find((m) => m.listed && m.supported && m.entry.use === use) ??
    null
  const tapModel = ready('select')
  const depthModel = ready('depth')
  const fetchIfNeeded = (m: ModelInfo): void => {
    if (m.state.kind !== 'ready' && m.state.kind !== 'downloading')
      void window.picx.addModel(m.entry.id)
  }
  const addTap = (m: ModelInfo): void => {
    fetchIfNeeded(m)
    const a = newArea('ai', params.areas, {
      model: m.entry.id,
      parts: [],
      name: 'Selection',
      tap: true
    })
    props.onChange({ ...params, areas: [...params.areas, a] })
    props.onSelect(a.id)
    props.onBrush({ ...props.brush, mode: null })
  }
  const addDepth = (m: ModelInfo, band: keyof typeof DEPTH_BANDS): void => {
    fetchIfNeeded(m)
    const a = newArea('depth', params.areas, undefined, band)
    props.onChange({ ...params, areas: [...params.areas, a] })
    props.onSelect(a.id)
    props.onBrush({ ...props.brush, mode: null })
  }
  const masks = maskModels(props.models)
  const main = MAIN_PARTS.map((id) => modelFor(props.models, id)).filter((c) => !!c)
  const badge = (m: ModelInfo): string | null =>
    m.state.kind === 'ready'
      ? null
      : m.state.kind === 'downloading'
        ? `${Math.round(m.state.fraction * 100)} %`
        : `↓ ${sizeText(m.entry.bytes)}`

  return (
    <section className="areas-panel">
      <div className="presets">
        {(['gradient', 'radial', 'brush'] as const).map((k) => (
          <button
            key={k}
            onClick={() => add(k)}
            disabled={full}
            title={full ? `At most ${MAX_AREAS} areas` : undefined}
          >
            + {KIND_NAME[k]}
          </button>
        ))}
      </div>
      {(tapModel || depthModel) && (
        <div className="presets ai-parts">
          {tapModel && (
            <button
              onClick={() => addTap(tapModel)}
              disabled={full}
              data-testid="add-tap"
              title={
                tapModel.state.kind === 'ready'
                  ? 'Click anything on the photo to select it'
                  : `Needs ${tapModel.entry.name} (${sizeText(tapModel.entry.bytes)}, ${tapModel.entry.licence}): click to download`
              }
            >
              + Tap to select
              {badge(tapModel) && <span className="badge">{badge(tapModel)}</span>}
            </button>
          )}
          {depthModel &&
            (['near', 'far'] as const).map((band) => (
              <button
                key={band}
                onClick={() => addDepth(depthModel, band)}
                disabled={full}
                data-testid={`add-${band}`}
                title={
                  depthModel.state.kind === 'ready'
                    ? band === 'near'
                      ? 'What is close to the camera'
                      : 'What is far away'
                    : `Needs ${depthModel.entry.name} (${sizeText(depthModel.entry.bytes)}, ${depthModel.entry.licence}): click to download`
                }
              >
                + {band === 'near' ? 'Near' : 'Far'}
                {badge(depthModel) && <span className="badge">{badge(depthModel)}</span>}
              </button>
            ))}
        </div>
      )}
      {masks.length > 0 && (
        <div className="presets ai-parts">
          {main.map(({ model, part }) => (
            <button
              key={part.id}
              onClick={() => addAi(model, part)}
              disabled={full}
              title={
                model.state.kind === 'ready'
                  ? `Find the ${part.name.toLowerCase()} with ${model.entry.name}`
                  : `Needs ${model.entry.name} (${sizeText(model.entry.bytes)}, ${model.entry.licence}): click to download`
              }
            >
              + {part.name}
              {badge(model) && <span className="badge">{badge(model)}</span>}
            </button>
          ))}
          <select
            aria-label="More parts"
            value=""
            disabled={full}
            onChange={(e) => {
              const [mid, pid] = e.target.value.split('|')
              const m = masks.find((x) => x.entry.id === mid)
              const part = m && partsOf(m.entry).find((x) => x.id === pid)
              if (m && part) addAi(m, part)
            }}
          >
            <option value="">More parts…</option>
            {masks.map((m) => (
              <optgroup
                key={m.entry.id}
                label={`${m.entry.name}${badge(m) ? ` (${badge(m)})` : ''}`}
              >
                {partsOf(m.entry)
                  .filter((x) => !MAIN_PARTS.includes(x.id))
                  .map((x) => (
                    <option key={x.id} value={`${m.entry.id}|${x.id}`}>
                      {x.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}
      {!params.areas.length && (
        <p className="muted tool-hint">Add an area, then change just that part of the photo.</p>
      )}
      <div className="area-list">
        {params.areas.map((a) => (
          <div
            key={a.id}
            className={`area-item ${a.id === selected ? 'on' : ''}`}
            data-testid="area-item"
            onClick={() => props.onSelect(a.id)}
          >
            {renaming?.id === a.id ? (
              <input
                autoFocus
                value={renaming.name}
                onChange={(e) => setRenaming({ id: a.id, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setArea({ ...a, name: renaming.name.trim() || a.name })
                    setRenaming(null)
                  } else if (e.key === 'Escape') setRenaming(null)
                  e.stopPropagation()
                }}
                onBlur={() => setRenaming(null)}
              />
            ) : (
              <span
                className="area-name"
                data-testid="area-name"
                title="Double-click to rename"
                onDoubleClick={() => setRenaming({ id: a.id, name: a.name })}
              >
                {a.name}
              </span>
            )}
            {props.aiState[a.id] === 'finding' && (
              <span className="area-finding" data-testid="area-finding">
                Finding…
              </span>
            )}
            {props.aiState[a.id] === 'missing' && (
              <span
                className="area-missing"
                title="Its model isn’t downloaded: only the brush applies"
              >
                No model
              </span>
            )}
            <button
              className="ghost small"
              aria-label={a.hidden ? 'Show' : 'Hide'}
              title={a.hidden ? 'Show' : 'Hide'}
              onClick={(e) => {
                e.stopPropagation()
                setArea({ ...a, hidden: !a.hidden })
              }}
            >
              {a.hidden ? '◌' : '◉'}
            </button>
            <button
              className="ghost small"
              aria-label="Delete area"
              title="Delete area"
              onClick={(e) => {
                e.stopPropagation()
                props.onChange({ ...params, areas: params.areas.filter((x) => x.id !== a.id) })
                if (selected === a.id) props.onSelect(null)
              }}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
      {area && (
        <div className="area-detail">
          <div className="presets">
            <label className="setting-inline">
              <input
                type="checkbox"
                checked={props.showOverlay}
                onChange={(e) => props.onShowOverlay(e.target.checked)}
              />{' '}
              Show area
            </label>
            <button
              className={area.invert ? 'on' : ''}
              onClick={() => setArea({ ...area, invert: !area.invert })}
            >
              Invert
            </button>
          </div>
          {area.kind === 'radial' && area.radial && (
            <RangeSlider
              label="Feather"
              min={0}
              max={100}
              value={Math.round(area.radial.feather * 100)}
              testId="area-feather"
              onChange={(v) =>
                setArea({ ...area, radial: { ...area.radial!, feather: v / 100 } }, 'area-feather')
              }
              onCommit={props.onCommit}
            />
          )}
          {area.ai?.points && (
            <div className="tap-tools">
              <p className="muted tool-hint" data-testid="tap-hint">
                {!area.ai.points.length
                  ? 'Click what you want on the photo.'
                  : area.ai.points.length >= MAX_TAPS
                    ? `That’s the most clicks (${MAX_TAPS}). Use the brush to fix the rest.`
                    : 'Click to add more; ⌥ Alt-click to take a place away.'}
              </p>
              <div className="presets">
                {(['Smaller', 'Larger'] as const).map((label) => {
                  const now = area.ai!.pick ?? props.picks[area.id] ?? null
                  const next = now == null ? null : now + (label === 'Smaller' ? -1 : 1)
                  return (
                    <button
                      key={label}
                      data-testid={`tap-${label.toLowerCase()}`}
                      disabled={!area.ai!.points!.length || next == null || next < 0 || next > 2}
                      onClick={() =>
                        setArea({ ...area, ai: { ...area.ai!, pick: next as 0 | 1 | 2 } })
                      }
                    >
                      {label}
                    </button>
                  )
                })}
                <button
                  disabled={!area.ai.points.length}
                  onClick={() =>
                    setArea({
                      ...area,
                      ai: { ...area.ai!, points: area.ai!.points!.slice(0, -1), pick: null }
                    })
                  }
                >
                  Undo click
                </button>
              </div>
            </div>
          )}
          {area.kind === 'depth' && area.depth && (
            <>
              <RangeSlider
                label="From (near)"
                min={0}
                max={100}
                value={Math.round(area.depth.from * 100)}
                testId="depth-from"
                onChange={(v) =>
                  setArea(
                    { ...area, depth: { ...area.depth!, from: Math.min(v / 100, area.depth!.to) } },
                    `area-${area.id}-from`
                  )
                }
                onCommit={props.onCommit}
              />
              <RangeSlider
                label="To (far)"
                min={0}
                max={100}
                value={Math.round(area.depth.to * 100)}
                testId="depth-to"
                onChange={(v) =>
                  setArea(
                    { ...area, depth: { ...area.depth!, to: Math.max(v / 100, area.depth!.from) } },
                    `area-${area.id}-to`
                  )
                }
                onCommit={props.onCommit}
              />
              <RangeSlider
                label="Soft edge"
                min={0}
                max={50}
                value={Math.round(area.depth.feather * 100)}
                testId="depth-feather"
                onChange={(v) =>
                  setArea(
                    { ...area, depth: { ...area.depth!, feather: v / 100 } },
                    `area-${area.id}-feather`
                  )
                }
                onCommit={props.onCommit}
              />
            </>
          )}
          <div className="presets">
            <button
              className={props.brush.mode === 'add' ? 'on' : ''}
              onClick={() =>
                props.onBrush({ ...props.brush, mode: props.brush.mode === 'add' ? null : 'add' })
              }
              title="Paint more of the photo into this area"
            >
              Brush: add
            </button>
            <button
              className={props.brush.mode === 'remove' ? 'on' : ''}
              onClick={() =>
                props.onBrush({
                  ...props.brush,
                  mode: props.brush.mode === 'remove' ? null : 'remove'
                })
              }
              title="Paint parts of the photo out of this area"
            >
              Brush: remove
            </button>
          </div>
          {props.brush.mode && (
            <RangeSlider
              label="Brush size"
              min={4}
              max={120}
              value={Math.round(props.brush.size * 1000)}
              testId="area-brush-size"
              onChange={(v) => props.onBrush({ ...props.brush, size: v / 1000 })}
              onCommit={() => undefined}
            />
          )}
          {(area.ai?.points ||
            area.ai?.parts.some((x) => ['subject', 'background', 'sky'].includes(x))) && (
            <div className="background-tools">
              <RangeSlider
                label="Blur"
                min={0}
                max={100}
                value={area.blur ?? 0}
                testId="area-blur"
                onChange={(v) => setArea({ ...area, blur: v || undefined }, `area-${area.id}-blur`)}
                onCommit={props.onCommit}
              />
              <span className="muted">Replace</span>
              <div className="swatches">
                {REPLACE.map(([name, color]) => (
                  <button
                    key={color}
                    aria-label={`Replace with ${name}`}
                    title={name}
                    className={`${area.replace && 'color' in area.replace && area.replace.color === color ? 'on' : ''} ${color === 'transparent' ? 'checker' : ''}`}
                    style={color === 'transparent' ? undefined : { background: color }}
                    onClick={() => setArea({ ...area, replace: { color } })}
                  />
                ))}
                <button
                  className={`ghost small ${area.replace && 'photo' in area.replace ? 'on' : ''}`}
                  data-testid="replace-photo"
                  title="Show another of your photos here, such as a different sky"
                  onClick={() => setChoosingPhoto(true)}
                >
                  {area.replace && 'photo' in area.replace ? 'Another photo…' : 'Photo…'}
                </button>
                {area.replace && (
                  <button
                    className="ghost small"
                    onClick={() => setArea({ ...area, replace: null })}
                  >
                    Keep it
                  </button>
                )}
              </div>
              {area.replace && 'photo' in area.replace && (
                <p className="muted tool-hint">
                  Use the sliders below to match its light to this photo.
                </p>
              )}
            </div>
          )}
          {choosingPhoto && (
            <VideoPicker
              kind="photo"
              title="Show a photo here"
              onClose={() => setChoosingPhoto(false)}
              onPick={(m) => {
                setChoosingPhoto(false)
                setArea({ ...area, replace: { photo: m.id } })
              }}
            />
          )}
          <div className="recolour">
            <span className="muted">Colour</span>
            <div className="swatches">
              {RECOLOURS.map(([name, hex]) => (
                <button
                  key={hex}
                  aria-label={`Recolour ${name}`}
                  title={name}
                  className={area.color?.hex === hex ? 'on' : ''}
                  style={{ background: hex }}
                  onClick={() =>
                    setArea({ ...area, color: { hex, strength: area.color?.strength ?? 80 } })
                  }
                />
              ))}
              <input
                type="color"
                aria-label="Recolour with any colour"
                value={area.color?.hex ?? '#808080'}
                onChange={(e) =>
                  setArea(
                    {
                      ...area,
                      color: { hex: e.target.value, strength: area.color?.strength ?? 80 }
                    },
                    `area-${area.id}-color`
                  )
                }
                onBlur={props.onCommit}
              />
              {area.color && (
                <button
                  className="ghost small"
                  onClick={() => setArea({ ...area, color: undefined })}
                >
                  No colour
                </button>
              )}
            </div>
            {area.color && (
              <RangeSlider
                label="Strength"
                min={0}
                max={100}
                value={area.color.strength}
                testId="area-recolor-strength"
                onChange={(v) =>
                  setArea(
                    { ...area, color: { ...area.color!, strength: v } },
                    `area-${area.id}-strength`
                  )
                }
                onCommit={props.onCommit}
              />
            )}
          </div>
          {AREA_ADJUST.map((k) => {
            const ev = k === 'exposure'
            const v = area.adjust[k] ?? 0
            return (
              <RangeSlider
                key={k}
                label={LABELS[k]}
                min={ev ? -300 : AREA_RANGES[k][0]}
                max={ev ? 300 : AREA_RANGES[k][1]}
                step={ev ? 5 : 1}
                value={ev ? Math.round(v * 100) : v}
                format={ev ? (x) => (x / 100).toFixed(2) : undefined}
                testId={`area-${k}`}
                onChange={(x) =>
                  setArea(
                    { ...area, adjust: { ...area.adjust, [k]: ev ? x / 100 : x } },
                    `area-${area.id}-${k}`
                  )
                }
                onCommit={props.onCommit}
              />
            )
          })}
        </div>
      )}
    </section>
  )
}
