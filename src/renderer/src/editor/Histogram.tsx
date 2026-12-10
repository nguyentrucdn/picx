import { useEffect, useRef } from 'react'

const W = 256
const H = 64

/** How dark to light the edited photo is, from what's on the editor's canvas. Redrawn after each change. */
export function Histogram(props: {
  canvas: React.RefObject<HTMLCanvasElement | null>
  version: unknown
}): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const t = setTimeout(() => {
      const src = props.canvas.current
      const out = ref.current?.getContext('2d')
      if (!src?.width || !out) return
      const small = new OffscreenCanvas(
        160,
        Math.max(1, Math.round((160 * src.height) / src.width))
      )
      const ctx = small.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(src, 0, 0, small.width, small.height)
      const px = ctx.getImageData(0, 0, small.width, small.height).data
      const bins = [0, 1, 2].map(() => new Float32Array(W))
      for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) bins[c][px[i + c]]++
      // the ends hold everything clipped; they'd flatten the rest
      const top = Math.max(1, ...bins.flatMap((b) => [...b.slice(2, W - 2)]))
      out.clearRect(0, 0, W, H)
      out.globalCompositeOperation = 'lighter'
      bins.forEach((b, c) => {
        out.fillStyle = ['#c0392b', '#2e9e57', '#3a6fd8'][c]
        out.beginPath()
        out.moveTo(0, H)
        for (let x = 0; x < W; x++)
          out.lineTo(x, H - Math.min(H, (Math.sqrt(b[x]) / Math.sqrt(top)) * H))
        out.lineTo(W, H)
        out.fill()
      })
    }, 60)
    return () => clearTimeout(t)
  }, [props.canvas, props.version])
  return (
    <canvas
      ref={ref}
      className="histogram"
      width={W}
      height={H}
      title="Dark to light"
      data-testid="histogram"
    />
  )
}
