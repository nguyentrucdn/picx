import { useState } from 'react'
import { HUES, type Hue, type HueShift } from '@shared/edits'

const SWATCH: Record<Hue, string> = {
  red: '#e5362d',
  orange: '#f08a24',
  yellow: '#f2d22c',
  green: '#3fbf4f',
  aqua: '#2cc6c9',
  blue: '#2f6bf2',
  purple: '#8a46e0',
  magenta: '#e03fae'
}
const NAME = (h: Hue): string => h[0].toUpperCase() + h.slice(1)

/** A plain −100…100 slider (the editor's Slider is tied to the main adjustments). */
export function RangeSlider(props: {
  label: string
  value: number
  min?: number
  max?: number
  testId: string
  step?: number
  /** Shown value (e.g. exposure as EV) when not the slider's own. */
  format?(v: number): string
  onChange(v: number): void
  onCommit(): void
}): React.JSX.Element {
  const { min = -100, max = 100 } = props
  return (
    <label className="slider" data-testid={props.testId}>
      <span
        className="slider-label"
        title="Double-click to reset"
        onDoubleClick={() => {
          props.onChange(min < 0 ? 0 : min)
          props.onCommit()
        }}
      >
        {props.label}
      </span>
      <span className="slider-value">
        {props.value > 0 && min < 0 ? `+${Math.round(props.value)}` : Math.round(props.value)}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={props.step ?? 1}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        onPointerUp={props.onCommit}
        onKeyUp={props.onCommit}
      />
    </label>
  )
}

/** Colour by hue: pick a hue, then move its hue, saturation and brightness. */
export function HueMixer(props: {
  hsl: Record<Hue, HueShift>
  onChange(h: Record<Hue, HueShift>, key: string): void
  onCommit(): void
}): React.JSX.Element {
  const [hue, setHue] = useState<Hue>('orange')
  const v = props.hsl[hue]
  const set = (k: keyof HueShift, x: number): void =>
    props.onChange({ ...props.hsl, [hue]: { ...v, [k]: x } }, `hsl-${hue}-${k}`)
  return (
    <div className="hue-mixer">
      <div className="hue-swatches">
        {HUES.map((h) => (
          <button
            key={h}
            aria-label={NAME(h)}
            title={NAME(h)}
            className={`${hue === h ? 'on' : ''} ${props.hsl[h].h || props.hsl[h].s || props.hsl[h].l ? 'changed' : ''}`}
            style={{ background: SWATCH[h] }}
            onClick={() => setHue(h)}
          />
        ))}
      </div>
      <RangeSlider
        label="Hue"
        value={v.h}
        testId="hue-h"
        onChange={(x) => set('h', x)}
        onCommit={props.onCommit}
      />
      <RangeSlider
        label="Saturation"
        value={v.s}
        testId="hue-s"
        onChange={(x) => set('s', x)}
        onCommit={props.onCommit}
      />
      <RangeSlider
        label="Brightness"
        value={v.l}
        testId="hue-l"
        onChange={(x) => set('l', x)}
        onCommit={props.onCommit}
      />
    </div>
  )
}
