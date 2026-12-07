import { useState } from 'react'
import { errorText } from '../store'

export function Onboarding(props: { onAdded(): void }): React.JSX.Element {
  const [drag, setDrag] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (fn: () => Promise<unknown>): Promise<void> => {
    setError(null)
    try {
      if (await fn()) props.onAdded()
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <div className="onboarding">
      <div
        className={`card ${drag ? 'drag' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          const f = e.dataTransfer.files[0]
          if (f) void run(() => window.picx.addFolderPath(window.picx.getPathForFile(f)))
        }}
      >
        <h2>Add your photo folders</h2>
        <p>
          picx indexes your folders where they are. Your original files are never changed, and everything runs on
          this computer.
        </p>
        <button className="primary" onClick={() => run(() => window.picx.addFolder())}>
          Add folder
        </button>
        <p style={{ marginTop: 14, marginBottom: 0, fontSize: 12, color: 'var(--text-3)' }}>
          or drop a folder here
        </p>
        {error && <div className="error">{error}</div>}
      </div>
    </div>
  )
}
