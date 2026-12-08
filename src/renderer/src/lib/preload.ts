import { useEffect, useRef } from 'react'

/** Load and decode these pictures ahead of time, so showing one is instant. Pass none until the current one is on screen. */
export function usePreload(urls: string[]): void {
  const held = useRef(new Map<string, HTMLImageElement>())
  const key = urls.join('\n')
  useEffect(() => {
    const next = new Map<string, HTMLImageElement>()
    for (const url of key ? key.split('\n') : []) {
      let img = held.current.get(url)
      if (!img) {
        img = new Image()
        img.src = url
        img.decode().catch(() => undefined) // shown as an error if the user gets there
      }
      next.set(url, img)
    }
    if (key) held.current = next // none: keep what's loaded while the current one appears
  }, [key])
}
