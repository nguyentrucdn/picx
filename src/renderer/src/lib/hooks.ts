import { useEffect, useState } from 'react'
import type { LibraryStatus } from '@shared/api'
import type { Folder, PhoneStatus } from '@shared/types'

/** Re-run `load` whenever the library changes; returns its latest result. */
export function useLibraryData<T>(load: () => Promise<T>, deps: unknown[], initial: T): [T, () => void] {
  const [data, setData] = useState<T>(initial)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    load().then((d) => alive && setData(d))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  useEffect(() => window.picx.onLibraryChanged(() => setTick((t) => t + 1)), [])
  return [data, () => setTick((t) => t + 1)]
}

export function useFolders(): [Folder[] | null, () => void] {
  return useLibraryData<Folder[] | null>(() => window.picx.listFolders(), [], null)
}

export function useStatus(): LibraryStatus {
  const [s, setS] = useState<LibraryStatus>({ scanning: false, seen: 0, thumbsPending: 0 })
  useEffect(() => {
    window.picx.getStatus().then(setS)
    return window.picx.onStatus(setS)
  }, [])
  return s
}

/** Connected phones, live. */
export function usePhones(): PhoneStatus[] {
  const [phones, setPhones] = useState<PhoneStatus[]>([])
  useEffect(() => {
    let live = true
    void window.picx.phoneStatus().then((p) => live && setPhones(p))
    const off = window.picx.onPhoneStatus((p) => setPhones(p))
    return () => {
      live = false
      off()
    }
  }, [])
  return phones
}
