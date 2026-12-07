import { useEffect, useState } from 'react'
import type { AnalysisStatus } from '@shared/types'

export function useAnalysisStatus(): AnalysisStatus {
  const [s, setS] = useState<AnalysisStatus>({
    available: true, state: 'idle', phase: null, done: 0, total: 0, foreground: false
  })
  useEffect(() => {
    window.picx.getAnalysisStatus().then(setS)
    return window.picx.onAnalysisStatus(setS)
  }, [])
  return s
}

/** Re-run when groups change (engine regroup or a decision). */
export function useGroupsVersion(): number {
  const [v, setV] = useState(0)
  useEffect(() => window.picx.onGroupsChanged(() => setV((n) => n + 1)), [])
  return v
}

let last = 0
/** Tell main the user is busy (scrolling, browsing) so background analysis can step aside. */
export function reportActivity(): void {
  const now = Date.now()
  if (now - last < 1000) return
  last = now
  void window.picx.reportActivity()
}
