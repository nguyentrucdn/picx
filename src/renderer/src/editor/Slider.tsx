import { RANGES, type Adjustment } from '@shared/edits'

export function Slider(props: {
  name: Adjustment
  label: string
  value: number
  step?: number
  onChange(v: number): void
  onCommit(): void
}): React.JSX.Element {
  const [min, max] = RANGES[props.name]
  const step = props.step ?? (props.name === 'exposure' ? 0.05 : 1)
  const shown =
    props.name === 'exposure'
      ? props.value.toFixed(2)
      : props.name === 'straighten'
        ? props.value.toFixed(1)
        : String(Math.round(props.value))
  return (
    <label className="slider" data-testid={`slider-${props.name}`}>
      <span
        className="slider-label"
        title="Double-click to reset"
        onDoubleClick={() => {
          props.onChange(0)
          props.onCommit()
        }}
      >
        {props.label}
      </span>
      <span className="slider-value">
        {props.value > 0 && props.name !== 'exposure' ? `+${shown}` : shown}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        onPointerUp={props.onCommit}
        onKeyUp={props.onCommit}
      />
    </label>
  )
}
