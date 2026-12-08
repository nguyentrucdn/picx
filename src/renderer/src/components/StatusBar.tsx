import { useStatus } from '../lib/hooks'
import { useApp } from '../store'
import { AnalysisStatusSegment } from './AnalysisStatus'
import { ThumbSizeSlider } from './ThumbSizeSlider'

export function StatusBar(): React.JSX.Element {
  const s = useStatus()
  const hasThumbs = useApp((a) => ['library', 'folders', 'albums', 'collections'].includes(a.view))
  const busy = s.scanning || s.thumbsPending > 0
  const text = s.scanning
    ? `Scanning… ${s.seen.toLocaleString()} files`
    : s.thumbsPending > 0
      ? `Making thumbnails… ${s.thumbsPending.toLocaleString()} left`
      : 'Up to date'
  return (
    <footer className="statusbar" data-testid="status">
      <span className={`dot ${busy ? 'busy' : ''}`} />
      <span>{text}</span>
      <AnalysisStatusSegment />
      {hasThumbs && <ThumbSizeSlider />}
    </footer>
  )
}
