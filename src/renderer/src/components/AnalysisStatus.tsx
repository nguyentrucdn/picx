import { useAnalysisStatus } from '../lib/analysis'

export function AnalysisStatusSegment(): React.JSX.Element | null {
  const s = useAnalysisStatus()
  if (!s.available || s.state === 'idle') return null
  const text =
    s.phase === 'grouping'
      ? 'Grouping similar photos…'
      : s.total > 0
        ? `${s.phase === 'people' ? 'Finding people' : 'Analysing photos'}… ${s.done.toLocaleString()} / ${s.total.toLocaleString()}`
        : 'Analysing photos…'
  return (
    <span className="analysis-seg" data-testid="analysis-status">
      <span>{s.state === 'paused' ? `${text} (paused)` : text}</span>
      {s.state === 'paused' ? (
        <button className="ghost small" title="Resume" onClick={() => window.picx.resumeAnalysis()}>
          ▶
        </button>
      ) : (
        <button className="ghost small" title="Pause" onClick={() => window.picx.pauseAnalysis()}>
          ⏸
        </button>
      )}
      <button className="ghost small" title="Stop" onClick={() => window.picx.cancelAnalysis()}>
        ✕
      </button>
    </span>
  )
}
