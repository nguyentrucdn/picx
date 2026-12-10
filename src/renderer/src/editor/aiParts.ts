import { partsOf, type ModelInfo } from '@shared/models'

/** Parts offered as their own buttons in the Areas tab (others are in "More parts…"). */
export const MAIN_PARTS = ['subject', 'background', 'sky', 'hair', 'skin']

export interface PartChoice {
  model: ModelInfo
  part: { id: string; name: string }
}

/** Mask models this picx can use, the downloaded ones first. */
export function maskModels(models: ModelInfo[]): ModelInfo[] {
  return models
    .filter((m) => m.listed && m.supported && m.entry.use === 'mask')
    .sort((a, b) => Number(b.state.kind === 'ready') - Number(a.state.kind === 'ready'))
}

/** The model to find this part with: a downloaded one if any. */
export function modelFor(models: ModelInfo[], part: string): PartChoice | null {
  for (const m of maskModels(models)) {
    const p = partsOf(m.entry).find((x) => x.id === part)
    if (p) return { model: m, part: p }
  }
  return null
}

/** "224 MB" */
export const sizeText = (bytes: number): string =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`
