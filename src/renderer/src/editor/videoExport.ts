import { DEFAULT_EDITS, type EditParams } from '@shared/edits'
import {
  finishedRange,
  finishedSize,
  hasLook,
  jobOf,
  shownTexts,
  videoLook,
  type VideoClip,
  type VideoJob,
  type VideoProject,
  type VideoText
} from '@shared/videoEdits'
import type { MediaItem } from '@shared/types'
import { EditRenderer } from './renderer'

const N = 33
const FONT = 'system-ui, -apple-system, sans-serif'

/** What these edits make of every colour (33 steps each way, red fastest), drawn by the same code as the preview. */
export function colourTable(edits: EditParams): Uint8Array {
  const img = new ImageData(N * N, N)
  for (let b = 0; b < N; b++)
    for (let g = 0; g < N; g++)
      for (let r = 0; r < N; r++)
        img.data.set(
          [r, g, b].map((v) => Math.round((v * 255) / (N - 1))).concat(255),
          (g * N * N + b * N + r) * 4
        )
  const src = new OffscreenCanvas(N * N, N)
  src.getContext('2d', { alpha: false })!.putImageData(img, 0, 0)
  const gl = new EditRenderer(new OffscreenCanvas(N * N, N))
  try {
    gl.setSource(src, N * N, N)
    gl.render({ ...DEFAULT_EDITS, ...videoLook(edits) }, N * N, N)
    gl.verifyOutput(N * N, N)
    const px = gl.readPixels()
    const out = new Uint8Array(N * N * N * 4)
    for (let b = 0; b < N; b++)
      for (let g = 0; g < N; g++) {
        const row = (g * N * N + b * N) * 4
        out.set(px.subarray(row, row + N * 4), (b * N * N + g * N) * 4)
      }
    return out
  } finally {
    gl.dispose()
  }
}

/** A text as a picture the size of the video. */
async function textPicture(t: VideoText, width: number, height: number): Promise<Uint8Array> {
  const c = new OffscreenCanvas(width, height)
  const ctx = c.getContext('2d')!
  const px = t.size * height
  ctx.font = `600 ${px}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = t.color
  ctx.shadowColor = 'rgba(0, 0, 0, 0.75)'
  ctx.shadowBlur = px * 0.15
  const lines = t.text.split('\n')
  lines.forEach((l, i) =>
    ctx.fillText(l, t.x * width, t.y * height + (i - (lines.length - 1) / 2) * px * 1.2)
  )
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
}

export async function buildJob(p: VideoProject): Promise<VideoJob> {
  const { width, height } = finishedSize(p)
  const overlays = await Promise.all(
    shownTexts(p).map(async (t) => ({
      png: await textPicture(t, width, height),
      ...finishedRange(p, t.start, t.end)!
    }))
  )
  return jobOf(
    p,
    p.clips.map((c) => (hasLook(c.edits) ? colourTable(c.edits) : null)),
    overlays
  )
}

/** A library video, ready to be edited. */
export function loadClip(m: MediaItem): Promise<VideoClip> {
  return new Promise((done, fail) => {
    const v = document.createElement('video')
    const end = (): void => {
      clearTimeout(timer)
      v.onloadedmetadata = v.onerror = null
      v.removeAttribute('src')
      v.load()
    }
    const no = (): void => {
      end()
      fail(new Error(`${m.name} can’t be played here, so it can’t be edited.`))
    }
    const timer = setTimeout(no, 30_000)
    v.preload = 'metadata'
    v.onerror = no
    v.onloadedmetadata = () => {
      const ms = v.duration * 1000
      const [width, height] = [v.videoWidth, v.videoHeight]
      if (!Number.isFinite(ms) || ms <= 0 || !width) return no()
      end()
      done({
        key: crypto.randomUUID(),
        id: m.id,
        name: m.name,
        ms,
        width,
        height,
        edits: { ...DEFAULT_EDITS }
      })
    }
    v.src = `picx://original/${m.id}`
  })
}
