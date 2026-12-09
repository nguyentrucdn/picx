import { nudgeSize } from '../lib/thumbPref'

type Range = { min: number; max: number; default: number; step: number }

/** Smaller–bigger thumbnails: drag, or click the small or big icon for a step. Double-click: the usual size. */
export function SizeSlider(props: {
  value: number
  range: Range
  onChange(n: number): void
}): React.JSX.Element {
  return (
    <span
      className="size-slider"
      title="Thumbnail size (double-click to reset; ⌘/Ctrl + scroll over the photos)"
    >
      <button
        className="small-icon"
        aria-label="Smaller thumbnails"
        tabIndex={-1}
        onClick={() => props.onChange(nudgeSize(props.value, props.range, -1))}
      >
        ▦
      </button>
      <input
        type="range"
        aria-label="Thumbnail size"
        min={props.range.min}
        max={props.range.max}
        step={props.range.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        onDoubleClick={() => props.onChange(props.range.default)}
        // give the keyboard back to the photos (arrows, Delete …)
        onPointerUp={(e) => e.currentTarget.blur()}
      />
      <button
        className="big-icon"
        aria-label="Bigger thumbnails"
        tabIndex={-1}
        onClick={() => props.onChange(nudgeSize(props.value, props.range, 1))}
      >
        ▦
      </button>
    </span>
  )
}
