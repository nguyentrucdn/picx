import { useStatus } from '../lib/hooks'
import { AnalysisStatusSegment } from './AnalysisStatus'

export function StatusBar(): React.JSX.Element {
  const s = useStatus()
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
    </footer>
  )
}
