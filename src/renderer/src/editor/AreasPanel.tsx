import { useState } from 'react'
import { AREA_ADJUST, MAX_AREAS, type Area, type AreaAdjust, type EditParams } from '@shared/edits'
import { RangeSlider } from './HueMixer'
import { newArea, type BrushState } from './areas'

const LABELS: Record<AreaAdjust, string> = {
  exposure: 'Exposure',
  contrast: 'Contrast',
  highlights: 'Highlights',
  shadows: 'Shadows',
  temperature: 'Temperature',
  tint: 'Tint',
  saturation: 'Saturation',
  clarity: 'Clarity'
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
}): React.JSX.Element {
  const { params, selected } = props
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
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
          {AREA_ADJUST.map((k) => {
            const ev = k === 'exposure'
            const v = area.adjust[k] ?? 0
            return (
              <RangeSlider
                key={k}
                label={LABELS[k]}
                min={ev ? -300 : -100}
                max={ev ? 300 : 100}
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
