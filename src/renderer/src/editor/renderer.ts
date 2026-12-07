import { geometryMatrix, type EditParams } from '@shared/edits'
import { FRAGMENT, VERTEX } from './shaders'

type Canvas = HTMLCanvasElement | OffscreenCanvas

const UNIFORMS = ['u_src', 'u_geom', 'u_exposure', 'u_contrast', 'u_highlights', 'u_shadows', 'u_temp', 'u_tint', 'u_vibrance', 'u_saturation'] as const

/** One WebGL2 pipeline for both the live preview and the full-resolution export. */
export class EditRenderer {
  private gl: WebGL2RenderingContext
  private program!: WebGLProgram
  private texture: WebGLTexture | null = null
  private loc = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>
  private source: TexImageSource | null = null
  private srcW = 0
  private srcH = 0
  private lostCb: (() => void) | null = null
  private restoredCb: (() => void) | null = null
  lost = false

  constructor(private canvas: Canvas) {
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: false })
    if (!gl) throw new Error('WebGL2 is not available')
    this.gl = gl as WebGL2RenderingContext
    canvas.addEventListener('webglcontextlost', ((e: Event) => {
      e.preventDefault()
      this.lost = true
      this.lostCb?.()
    }) as EventListener)
    canvas.addEventListener('webglcontextrestored', (() => {
      this.lost = false
      this.init()
      if (this.source) this.upload(this.source, this.srcW, this.srcH)
      this.restoredCb?.()
    }) as EventListener)
    this.init()
  }

  get maxTextureSize(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number
  }

  onContextLost(cb: () => void): void {
    this.lostCb = cb
  }

  onContextRestored(cb: () => void): void {
    this.restoredCb = cb
  }

  private init(): void {
    const gl = this.gl
    const compile = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error')
      return s
    }
    const p = gl.createProgram()!
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, FRAGMENT))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link error')
    this.program = p
    for (const u of UNIFORMS) this.loc[u] = gl.getUniformLocation(p, u)
    gl.bindVertexArray(gl.createVertexArray())
  }

  /** Upload the source image (already EXIF-oriented, at most maxTextureSize on its long side). */
  setSource(src: TexImageSource, width: number, height: number): void {
    this.source = src
    this.srcW = width
    this.srcH = height
    this.upload(src, width, height)
  }

  private upload(src: TexImageSource, _w: number, _h: number): void {
    const gl = this.gl
    if (this.texture) gl.deleteTexture(this.texture)
    this.texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  /** Draw the edited image at outW × outH (the canvas is resized to match). */
  render(p: EditParams, outW: number, outH: number): void {
    if (this.lost || !this.texture) return
    const gl = this.gl
    if (this.canvas.width !== outW) this.canvas.width = outW
    if (this.canvas.height !== outH) this.canvas.height = outH
    gl.viewport(0, 0, outW, outH)
    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.uniform1i(this.loc.u_src, 0)
    gl.uniformMatrix3fv(this.loc.u_geom, false, geometryMatrix(this.srcW, this.srcH, p))
    gl.uniform1f(this.loc.u_exposure, p.exposure)
    gl.uniform1f(this.loc.u_contrast, p.contrast / 100)
    gl.uniform1f(this.loc.u_highlights, p.highlights / 100)
    gl.uniform1f(this.loc.u_shadows, p.shadows / 100)
    gl.uniform1f(this.loc.u_temp, p.temperature / 100)
    gl.uniform1f(this.loc.u_tint, p.tint / 100)
    gl.uniform1f(this.loc.u_vibrance, p.vibrance / 100)
    gl.uniform1f(this.loc.u_saturation, p.saturation / 100)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** RGBA pixels of the last render, top row first. */
  readPixels(): Uint8Array {
    const gl = this.gl
    const w = this.canvas.width
    const h = this.canvas.height
    const raw = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw)
    const out = new Uint8Array(raw.length)
    const row = w * 4
    for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * row, (h - y) * row), y * row)
    return out
  }

  /**
   * Throw unless the last render really produced outW×outH pixels: the context may have been lost
   * (GPU reset, sleep) or the drawing buffer silently made smaller (out of memory). Call before encoding.
   */
  verifyOutput(outW: number, outH: number): void {
    const gl = this.gl
    if (this.lost || gl.isContextLost() || !this.texture)
      throw new Error('The graphics processor was reset while rendering. Please try again.')
    if (gl.drawingBufferWidth !== outW || gl.drawingBufferHeight !== outH)
      throw new Error('This computer’s graphics couldn’t render an image this large. Choose a smaller size.')
  }

  dispose(): void {
    if (this.texture) this.gl.deleteTexture(this.texture)
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
