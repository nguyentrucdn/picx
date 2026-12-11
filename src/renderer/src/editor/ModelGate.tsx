import { modelBytes, type ModelInfo } from '@shared/models'
import { sizeText } from './aiParts'

/** In place of a tool whose model isn't downloaded: what it does, and a button to download it. */
export function DownloadRow(props: {
  model: ModelInfo
  /** What the tool does, e.g. "Blur by distance, like a camera lens". */
  what: string
  testId: string
}): React.JSX.Element {
  const m = props.model
  return (
    <div className="slider-row-note">
      <span className="muted">{props.what}</span>
      <button
        className="ghost small ai-parts"
        data-testid={props.testId}
        disabled={m.state.kind === 'downloading'}
        title={`Needs ${m.entry.name} (${sizeText(modelBytes(m.entry))}, ${m.entry.licence})`}
        onClick={() => void window.picx.addModel(m.entry.id)}
      >
        Download
        <span className="badge">
          {m.state.kind === 'downloading'
            ? `${Math.round(m.state.fraction * 100)} %`
            : `↓ ${sizeText(modelBytes(m.entry))}`}
        </span>
      </button>
    </div>
  )
}
