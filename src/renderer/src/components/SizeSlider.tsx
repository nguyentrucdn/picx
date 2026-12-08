/** Smaller–bigger thumbnails. Double-click: the usual size. */
export function SizeSlider(props: { value: number; range: { min: number; max: number; default: number; step: number }; onChange(n: number): void }): React.JSX.Element {
  return (
    <label className="size-slider" title="Thumbnail size (double-click to reset)">
      <span className="small-icon">▦</span>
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
      <span className="big-icon">▦</span>
    </label>
  )
}
