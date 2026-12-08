import { normalizeEdits } from '@shared/edits'
import { useEffect } from 'react'
import { renderFullRes } from '../editor/exportImage'
import { usePhoneSync } from './hooks'

/** Render the finished copies of edited photos that are to go to the phone, one at a time. */
export function useSyncRendering(): void {
  const next = usePhoneSync()?.toRender
  const id = next?.id
  const version = next?.version
  useEffect(() => {
    if (id == null || version == null) return
    void (async () => {
      let png: Uint8Array | null = null
      try {
        const saved = await window.picx.getEdits(id)
        if (saved && saved.version !== version) return // edited again: the next status asks for that one
        if (saved) png = (await renderFullRes(id, normalizeEdits(saved.params), null)).bytes
      } catch {
        // can't be rendered: say so, and go on with the others
      }
      await window.picx.phoneSyncRendered(id, version, png)
    })()
  }, [id, version])
}
