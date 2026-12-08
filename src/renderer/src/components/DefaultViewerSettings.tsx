import { useEffect, useState } from 'react'
import type { DefaultViewer } from '@shared/types'
import { currentPlatform } from '../lib/fileManager'

const STEPS: Record<string, string> = {
  darwin: 'In Finder, select a photo and choose File → Get Info. Under “Open with”, choose picx, then click Change All. Repeat for each type of photo or video.',
  win32: 'In Windows’ Default apps, choose picx, then pick it for each type of photo or video.',
  linux: 'In your file manager, open a photo’s properties, then make picx the default under “Open With”. Repeat for each type of photo or video.'
}

/** Make picx the app that opens photos and videos on this computer. */
export function DefaultViewerSettings(): React.JSX.Element {
  const platform = currentPlatform()
  const [is, setIs] = useState<DefaultViewer>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => void window.picx.defaultViewer().then(setIs), [])

  const use = async (kind: 'photos' | 'videos'): Promise<void> => {
    setBusy(true)
    const now = await window.picx.defaultViewer(kind)
    setIs(now)
    setFailed(!now?.[kind])
    setBusy(false)
  }

  return (
    <section data-testid="default-viewer">
      <h2>Default viewer</h2>
      <p className="muted">Open photos and videos in picx when you double-click them. They aren’t added to your library.</p>
      {is ? (
        <div className="row-actions">
          {(['photos', 'videos'] as const).map((k) => (
            <button key={k} disabled={busy || is[k]} onClick={() => void use(k)}>
              {is[k] ? `✓ Used for ${k}` : `Use for ${k}`}
            </button>
          ))}
        </div>
      ) : (
        platform === 'win32' && <button onClick={() => void window.picx.defaultViewer('photos')}>Open Default apps</button>
      )}
      {(failed || !is) && (
        <p className="muted">
          {failed && 'macOS didn’t change it for every type. '}
          {STEPS[platform]}
        </p>
      )}
    </section>
  )
}
