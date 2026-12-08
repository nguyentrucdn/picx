import { THUMB } from '../lib/thumbPref'
import { useApp } from '../store'
import { SizeSlider } from './SizeSlider'

/** Thumbnail size of every grid: Library, Folders, Albums, Collections. */
export function ThumbSizeSlider(): React.JSX.Element {
  return <SizeSlider value={useApp((s) => s.thumbSize)} range={THUMB} onChange={useApp((s) => s.setThumbSize)} />
}
