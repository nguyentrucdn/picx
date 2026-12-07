import { useEffect, useState } from 'react'
import type { UpdateState } from '@shared/types'

export function useUpdateStatus(): UpdateState {
  const [s, setS] = useState<UpdateState>({ state: 'idle' })
  useEffect(() => {
    void window.picx.getUpdateStatus().then(setS)
    return window.picx.onUpdateStatus(setS)
  }, [])
  return s
}

/** The buttons for the current update state ("Download", "Restart to update", "Get it"). */
export function UpdateActions(props: { s: UpdateState }): React.JSX.Element | null {
  const { s } = props
  if (s.state === 'available')
    return s.manual ? (
      <button className="primary" onClick={() => window.picx.openReleasePage()}>
        Get it
      </button>
    ) : (
      <button className="primary" onClick={() => window.picx.downloadUpdate()}>
        Download
      </button>
    )
  if (s.state === 'ready')
    return (
      <button className="primary" onClick={() => window.picx.installUpdate()}>
        Restart to update
      </button>
    )
  return null
}

export function updateText(s: UpdateState): string {
  switch (s.state) {
    case 'checking':
      return 'Checking for updates…'
    case 'none':
      return 'picx is up to date.'
    case 'available':
      return `picx ${s.version} is available.`
    case 'downloading':
      return `Downloading picx ${s.version}… ${s.percent}%`
    case 'ready':
      return `picx ${s.version} is ready to install.`
    case 'error':
      return s.message
    default:
      return ''
  }
}

/** Small corner notice when a new version is found or downloaded; dismissible. */
export function UpdateBanner(): React.JSX.Element | null {
  const s = useUpdateStatus()
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (s.state !== 'available' && s.state !== 'ready') return null
  const key = `${s.state}-${s.version}`
  if (dismissed === key) return null
  return (
    <div className="update-banner" data-testid="update-banner">
      <span>{updateText(s)}</span>
      <UpdateActions s={s} />
      <button className="ghost" onClick={() => setDismissed(key)} title="Not now">
        ✕
      </button>
    </div>
  )
}
