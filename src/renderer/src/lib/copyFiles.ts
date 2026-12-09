import { normalizeEdits } from '@shared/edits'
import { renderFullRes } from '../editor/exportImage'

/**
 * Put library items on the clipboard as files: originals as they are, edited photos as JPEGs with their edits
 * (rendered here, one at a time). Says how it went with `note`.
 */
export async function copyItems(ids: number[], note: (text: string) => void): Promise<void> {
  const items: { id: number; prepared?: string }[] = []
  let told = false
  for (const id of ids) {
    const m = await window.picx.getMedia(id)
    if (!m) continue
    const saved = m.kind === 'photo' && m.editVersion > 0 ? await window.picx.getEdits(id) : null
    if (!saved) {
      items.push({ id })
      continue
    }
    if (!told) note('Copying…')
    told = true
    const png = (await renderFullRes(id, normalizeEdits(saved.params), null)).bytes
    items.push({ id, prepared: await window.picx.prepareCopy(id, png) })
  }
  if (!items.length) return
  await window.picx.copyFiles(items)
  note(items.length === 1 ? 'Copied' : `Copied ${items.length.toLocaleString()} files`)
}
