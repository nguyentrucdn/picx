import { useEffect, useState } from 'react'
import type { ModelInfo } from '@shared/models'

/** Downloaded AI styles the editor can use, kept up to date as models come and go. */
export function useStyleModels(): ModelInfo[] {
  const [models, setModels] = useState<ModelInfo[]>([])
  useEffect(() => {
    const load = (): void => void window.picx.listModels().then(setModels)
    load()
    return window.picx.onModels(load)
  }, [])
  return models
}
