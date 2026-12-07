// Runs in the hidden video-probe window. Main calls window.probe(url, wantFrame) via executeJavaScript.
interface ProbeOut {
  width?: number
  height?: number
  durationMs?: number
  dataUrl?: string
  error?: 'unsupported' | 'timeout'
}

const MAX = 2048

function probe(url: string, wantFrame: boolean): Promise<ProbeOut> {
  return new Promise((resolve) => {
    const v = document.createElement('video')
    v.muted = true
    v.preload = 'auto'
    // picx:// is cross-origin to this page; CORS mode keeps the canvas exportable.
    v.crossOrigin = 'anonymous'
    let finished = false
    const done = (r: ProbeOut): void => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      v.removeAttribute('src')
      v.load()
      resolve(r)
    }
    const timer = setTimeout(() => done({ error: 'timeout' }), 15000)
    v.onerror = () => done({ error: 'unsupported' })
    v.onloadedmetadata = () => {
      if (!v.videoWidth || !v.videoHeight) return done({ error: 'unsupported' })
      const meta = {
        width: v.videoWidth,
        height: v.videoHeight,
        durationMs: isFinite(v.duration) ? Math.round(v.duration * 1000) : 0
      }
      if (!wantFrame) return done(meta)
      const grab = (): void => {
        try {
          draw()
        } catch {
          done({ error: 'unsupported' })
        }
      }
      const draw = (): void => {
        const scale = Math.min(1, MAX / Math.max(v.videoWidth, v.videoHeight))
        const c = document.createElement('canvas')
        c.width = Math.round(v.videoWidth * scale)
        c.height = Math.round(v.videoHeight * scale)
        c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
        done({ ...meta, dataUrl: c.toDataURL('image/jpeg', 0.9) })
      }
      // Streams without a known duration (e.g. MediaRecorder WebM) cannot seek: use the first frame.
      const target = isFinite(v.duration) ? Math.min(1, v.duration / 10) : 0
      v.onloadeddata = () => {
        if (target < 0.05) return grab()
        v.onseeked = grab
        v.currentTime = target
      }
    }
    v.src = url
  })
}

;(window as unknown as { probe: typeof probe }).probe = probe
