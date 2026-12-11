import {
  borderInset,
  curveLut,
  geometryMatrix,
  HUES,
  photoSize,
  type EditParams
} from '@shared/edits'
import { brushMask } from './marks'
import { retouched } from './retouch'
import { FRAGMENT, VERTEX } from './shaders'
import { EFFECTS, STYLE_FRAGMENT } from './styleShader'
import { AREA_FRAGMENT, BLUR_FRAGMENT, LENS_FRAGMENT, LENS_MIX_FRAGMENT } from './areaShader'
import { areaMask } from './marks'

type Canvas = HTMLCanvasElement | OffscreenCanvas

const UNIFORMS = [
  'u_src',
  'u_geom',
  'u_exposure',
  'u_contrast',
  'u_highlights',
  'u_shadows',
  'u_temp',
  'u_tint',
  'u_vibrance',
  'u_saturation',
  'u_whites',
  'u_blacks',
  'u_clarity',
  'u_sharpness',
  'u_noise',
  'u_vignette',
  'u_low',
  'u_step',
  'u_mask',
  'u_curves',
  'u_hsl',
  'u_grain',
  'u_srcPx',
  'u_depth',
  'u_haze',
  'u_air'
] as const

/** Detail effects work on a photo as if its long side were this, so previews and exports look alike. */
const DETAIL_SIDE = 2400
/** Long side of the blurred copy that clarity compares with. */
const LOW_SIDE = 256

const NONE = '[]'
const STYLE_UNIFORMS = ['u_src', 'u_styled', 'u_effect', 'u_strength', 'u_px'] as const
const AREA_UNIFORMS = [
  'u_prev',
  'u_strokes',
  'u_low',
  'u_geom',
  'u_kind',
  'u_line',
  'u_ellipse',
  'u_shape',
  'u_srcPx',
  'u_invert',
  'u_exposure',
  'u_contrast',
  'u_highlights',
  'u_shadows',
  'u_temp',
  'u_tint',
  'u_saturation',
  'u_clarity',
  'u_smooth',
  'u_overlay',
  'u_aiMask',
  'u_hasAi',
  'u_recolor',
  'u_blurred',
  'u_hasBlur',
  'u_replaceMode',
  'u_replace',
  'u_replaceImg',
  'u_cover',
  'u_depth',
  'u_hasDepth',
  'u_band'
] as const
const KINDS = { gradient: 0, radial: 1, brush: 2, ai: 3, depth: 4 } as const
const LENS_UNIFORMS = ['u_src', 'u_depth', 'u_geom', 'u_px', 'u_lens'] as const
const MIX_UNIFORMS = ['u_sharp', 'u_blurred', 'u_depth', 'u_geom', 'u_lens', 'u_scale'] as const
/** Lens blur at 100: its largest radius, as a fraction of the photo's long side. */
const LENS_MAX = 0.02
/** Distances this close to the focus stay sharp. */
const LENS_SHARP = 0.04
/** The first lens pass is made small enough that its largest radius is about this many pixels. */
const LENS_RADIUS = 14

/** One WebGL2 pipeline for both the live preview and the full-resolution export. */
export class EditRenderer {
  private gl: WebGL2RenderingContext
  private program!: WebGLProgram
  private texture: WebGLTexture | null = null
  private low: WebGLTexture | null = null
  private mask: WebGLTexture | null = null
  /** The retouching in `texture` and the strokes in `mask`. */
  private retouchKey = NONE
  private maskKey = NONE
  private curvesTex: WebGLTexture | null = null
  /** Area passes: their program, two pictures to work between, and each area's brush mask. */
  private areaProgram!: WebGLProgram
  private blurProgram!: WebGLProgram
  private blurLoc = {
    u_src: null as WebGLUniformLocation | null,
    u_step: null as WebGLUniformLocation | null
  }
  private areaLoc = {} as Record<(typeof AREA_UNIFORMS)[number], WebGLUniformLocation | null>
  private ping: { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }[] = []
  private areaMasks = new Map<string, { key: string; tex: WebGLTexture }>()
  /** The photo as the colourise model coloured it, and which one it is (for the retouch key). */
  private colorized: { image: TexImageSource; version: number } | null = null
  private colorizedVersion = 0
  /** Erase patches, by erasure id. */
  private patches = new Map<
    string,
    { image: TexImageSource; box: { x: number; y: number; w: number; h: number } }
  >()
  /** How near each place is (white near), from the depth model; its texture; the air colour far away. */
  private depth: {
    image: TexImageSource
    tex: WebGLTexture | null
    air: [number, number, number] | null
  } | null = null
  /** The photo with camera shake fixed, and which one it is (for the retouch key). */
  private deblurred: { image: TexImageSource; version: number } | null = null
  /** The photo's faces restored (transparent elsewhere), and which one it is. */
  private restored: { image: TexImageSource; version: number } | null = null
  /** Other photos shown in areas (Replace › Photo), by media id. */
  private replacePhotos = new Map<number, { image: TexImageSource; tex: WebGLTexture | null }>()
  private lensProgram!: WebGLProgram
  private mixProgram!: WebGLProgram
  private lensLoc = {} as Record<(typeof LENS_UNIFORMS)[number], WebGLUniformLocation | null>
  private mixLoc = {} as Record<(typeof MIX_UNIFORMS)[number], WebGLUniformLocation | null>
  /** AI areas' masks, by area id: the picture and its texture. */
  private aiMasks = new Map<string, { img: TexImageSource; tex: WebGLTexture | null }>()
  private curvesKey = ''
  private loc = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>
  private source: TexImageSource | null = null
  /** The style pass: its program, the photo in its style, and what that was made from. */
  private styleProgram!: WebGLProgram
  private styleLoc = {} as Record<(typeof STYLE_UNIFORMS)[number], WebGLUniformLocation | null>
  private styledSource: TexImageSource | null = null
  private styledTex: WebGLTexture | null = null
  private styledVersion = 0
  private passTex: WebGLTexture | null = null
  private passFbo: WebGLFramebuffer | null = null
  private passKey = ''
  private srcW = 0
  private srcH = 0
  private lostCb: (() => void) | null = null
  private restoredCb: (() => void) | null = null
  lost = false

  constructor(private canvas: Canvas) {
    const gl = canvas.getContext('webgl2', {
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
      antialias: false
    })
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
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(s) ?? 'shader error')
      return s
    }
    const link = (fragment: string): WebGLProgram => {
      const p = gl.createProgram()!
      gl.attachShader(p, compile(gl.VERTEX_SHADER, VERTEX))
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fragment))
      gl.linkProgram(p)
      if (!gl.getProgramParameter(p, gl.LINK_STATUS))
        throw new Error(gl.getProgramInfoLog(p) ?? 'link error')
      return p
    }
    this.program = link(FRAGMENT)
    for (const u of UNIFORMS) this.loc[u] = gl.getUniformLocation(this.program, u)
    this.areaProgram = link(AREA_FRAGMENT)
    for (const u of AREA_UNIFORMS) this.areaLoc[u] = gl.getUniformLocation(this.areaProgram, u)
    this.blurProgram = link(BLUR_FRAGMENT)
    this.blurLoc.u_src = gl.getUniformLocation(this.blurProgram, 'u_src')
    this.blurLoc.u_step = gl.getUniformLocation(this.blurProgram, 'u_step')
    this.lensProgram = link(LENS_FRAGMENT)
    for (const u of LENS_UNIFORMS) this.lensLoc[u] = gl.getUniformLocation(this.lensProgram, u)
    this.mixProgram = link(LENS_MIX_FRAGMENT)
    for (const u of MIX_UNIFORMS) this.mixLoc[u] = gl.getUniformLocation(this.mixProgram, u)
    if (this.depth) this.depth.tex = null
    for (const r of this.replacePhotos.values()) r.tex = null
    this.ping = []
    this.areaMasks.clear()
    for (const m of this.aiMasks.values()) m.tex = null // made again from their pictures
    this.styleProgram = link(STYLE_FRAGMENT)
    for (const u of STYLE_UNIFORMS) this.styleLoc[u] = gl.getUniformLocation(this.styleProgram, u)
    this.styledTex = this.passTex = this.passFbo = this.curvesTex = null
    this.curvesKey = ''
    this.passKey = ''
    if (this.styledSource) this.styledTex = this.makeTexture(this.styledSource)
    gl.bindVertexArray(gl.createVertexArray())
  }

  /** Upload the source image (already EXIF-oriented, at most maxTextureSize on its long side). */
  setSource(src: TexImageSource, width: number, height: number): void {
    this.source = src
    this.srcW = width
    this.srcH = height
    this.upload(src, width, height)
  }

  /** The photo as an AI style made it (any size; it is stretched over the photo), or null for none. */
  setStyled(img: TexImageSource | null): void {
    this.styledSource = img
    this.styledVersion++
    const gl = this.gl
    if (this.styledTex) gl.deleteTexture(this.styledTex)
    this.styledTex = img ? this.makeTexture(img) : null
  }

  /** A video's picture of the moment. (Only for edits without detail effects: those need more preparation.) */
  setFrame(src: TexImageSource, width: number, height: number): void {
    if (!this.texture) return this.setSource(src, width, height)
    this.source = src
    this.srcW = width
    this.srcH = height
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
  }

  private upload(src: TexImageSource, w: number, h: number): void {
    this.retouchKey = NONE
    this.passKey = ''
    this.maskKey = ''
    this.gl.activeTexture(this.gl.TEXTURE0)
    if (this.texture) this.gl.deleteTexture(this.texture)
    this.texture = this.makeTexture(src)
    const s = Math.min(1, LOW_SIDE / Math.max(w, h))
    const small = new OffscreenCanvas(
      Math.max(1, Math.round(w * s)),
      Math.max(1, Math.round(h * s))
    )
    const ctx = small.getContext('2d', { alpha: false })!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(src as CanvasImageSource, 0, 0, small.width, small.height)
    const soft = new OffscreenCanvas(small.width, small.height)
    const sctx = soft.getContext('2d', { alpha: false })!
    sctx.drawImage(small, 0, 0) // under the blur, so it doesn't fade to black at the borders
    sctx.filter = `blur(${Math.max(small.width, small.height) / 64}px)`
    sctx.drawImage(small, 0, 0)
    if (this.low) this.gl.deleteTexture(this.low)
    this.low = this.makeTexture(soft)
  }

  private makeTexture(src: TexImageSource): WebGLTexture {
    const gl = this.gl
    const texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }

  /** Bring the retouched photo and the brush mask up to date with these edits. */
  private prepare(p: EditParams): void {
    const gl = this.gl
    // erasures first (their patches, in order), then spots and red eyes
    const erased = p.erasures.filter((e) => this.patches.has(e.id))
    const colour = p.colorize > 0 && this.colorized ? this.colorized : null
    const sharp = p.deblur > 0 && this.deblurred ? this.deblurred : null
    const faces = p.restore > 0 && this.restored ? this.restored : null
    const retouch =
      p.spots.length || p.eyes.length || erased.length || colour || sharp || faces
        ? JSON.stringify([
            p.spots,
            p.eyes,
            erased.map((e) => e.id),
            colour ? [colour.version, p.colorize] : 0,
            sharp ? [sharp.version, p.deblur] : 0,
            faces ? [faces.version, p.restore] : 0
          ])
        : NONE
    if (retouch !== this.retouchKey && this.source) {
      this.retouchKey = retouch
      gl.activeTexture(gl.TEXTURE0)
      if (this.texture) gl.deleteTexture(this.texture)
      let base: TexImageSource = this.source
      if (erased.length || colour || sharp || faces) {
        const c = new OffscreenCanvas(this.srcW, this.srcH)
        const g = c.getContext('2d')!
        g.drawImage(this.source as CanvasImageSource, 0, 0, this.srcW, this.srcH)
        if (sharp) {
          // camera shake fixed, as strongly as asked; under everything else
          g.globalAlpha = p.deblur / 100
          g.drawImage(sharp.image as CanvasImageSource, 0, 0, this.srcW, this.srcH)
          g.globalAlpha = 1
        }
        if (faces) {
          // restored faces over the photo, as strongly as asked
          g.globalAlpha = p.restore / 100
          g.drawImage(faces.image as CanvasImageSource, 0, 0, this.srcW, this.srcH)
          g.globalAlpha = 1
        }
        for (const e of erased) {
          const { image, box } = this.patches.get(e.id)!
          g.drawImage(
            image as CanvasImageSource,
            box.x * this.srcW,
            box.y * this.srcH,
            box.w * this.srcW,
            box.h * this.srcH
          )
        }
        if (colour) {
          // the model's hue and saturation on this picture's own lightness, as strong as asked
          g.globalCompositeOperation = 'color'
          g.globalAlpha = p.colorize / 100
          g.drawImage(colour.image as CanvasImageSource, 0, 0, this.srcW, this.srcH)
        }
        base = c
      }
      this.texture = this.makeTexture(
        p.spots.length || p.eyes.length
          ? retouched(base as CanvasImageSource, this.srcW, this.srcH, p.spots, p.eyes)
          : base
      )
    }
    this.prepareStyle(p)
    const strokes = p.strokes.length ? JSON.stringify(p.strokes) : NONE
    if (strokes !== this.maskKey) {
      this.maskKey = strokes
      gl.activeTexture(gl.TEXTURE2)
      if (this.mask) gl.deleteTexture(this.mask)
      this.mask = this.makeTexture(
        p.strokes.length ? brushMask(p.strokes, this.srcW, this.srcH) : new ImageData(1, 1)
      )
    }
  }

  /** Which effect the edits ask for and can have now: none when there is no style, or an AI style has no picture yet. */
  private effectOf(p: EditParams): number {
    if (!p.style || p.style.strength <= 0) return 0
    return EFFECTS[p.style.id] ?? (this.styledTex ? 1 : 0)
  }

  /** Draw the photo in its style into passTex, when the style, its strength or the photo under it changed. */
  private prepareStyle(p: EditParams): void {
    const effect = this.effectOf(p)
    if (!effect || !this.texture) return
    const key = `${this.retouchKey}|${effect}|${p.style!.strength}|${this.styledVersion}|${this.srcW}x${this.srcH}`
    if (key === this.passKey && this.passTex) return
    this.passKey = key
    const gl = this.gl
    if (!this.passTex) {
      this.passFbo = gl.createFramebuffer()
    } else gl.deleteTexture(this.passTex)
    gl.activeTexture(gl.TEXTURE3)
    this.passTex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.passTex)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      this.srcW,
      this.srcH,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null
    )
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.passFbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.passTex, 0)
    gl.viewport(0, 0, this.srcW, this.srcH)
    gl.useProgram(this.styleProgram)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.uniform1i(this.styleLoc.u_src, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.styledTex)
    gl.uniform1i(this.styleLoc.u_styled, 1)
    gl.uniform1i(this.styleLoc.u_effect, effect)
    gl.uniform1f(this.styleLoc.u_strength, p.style!.strength / 100)
    const step = Math.max(1, Math.max(this.srcW, this.srcH) / DETAIL_SIDE)
    gl.uniform2f(this.styleLoc.u_px, step / this.srcW, step / this.srcH)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  /** Draw the edited image at outW × outH (the canvas is resized to match). */
  /** `showArea`: tint that area red (while it is being edited). */
  render(p: EditParams, outW: number, outH: number, opts: { showArea?: string } = {}): void {
    if (this.lost || !this.texture) return
    this.prepare(p)
    const gl = this.gl
    if (this.canvas.width !== outW) this.canvas.width = outW
    if (this.canvas.height !== outH) this.canvas.height = outH
    // a border: the canvas in its colour, the photo inset
    const b = borderInset(this.srcW, this.srcH, p, outW, outH)
    if (b > 0) {
      const c = p.border.color
      gl.clearColor(
        parseInt(c.slice(1, 3), 16) / 255,
        parseInt(c.slice(3, 5), 16) / 255,
        parseInt(c.slice(5, 7), 16) / 255,
        1
      )
      gl.viewport(0, 0, outW, outH)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    const pw = Math.max(1, outW - 2 * b)
    const ph = Math.max(1, outH - 2 * b)
    const areas = p.areas.filter(
      (a) =>
        !a.hidden &&
        (a.id === opts.showArea ||
          !!a.color ||
          !!a.blur ||
          !!a.replace ||
          Object.values(a.adjust).some((v) => v))
    )
    const lens = p.lensBlur.amount > 0 && this.depthTex() ? p.lensBlur : null
    if (!areas.length && !lens) {
      gl.viewport(b, b, pw, ph)
      this.drawMain(p)
      return
    }
    // with areas: the photo into one picture, then each area from one picture to the other, the last to the canvas
    // (or, with lens blur, to a picture the lens passes take to the canvas)
    const [A, B] = [this.target(0, pw, ph), this.target(1, pw, ph)]
    gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo)
    gl.viewport(0, 0, pw, ph)
    this.drawMain(p)
    let from = A
    let to = B
    for (let i = 0; i < areas.length; i++) {
      const last = i === areas.length - 1 && !lens
      const a = areas[i]
      // blur: up to 3 % of the photo's long side, as a lens would; smoothing: a slight blur to soften toward
      const smooth = a.adjust.smooth ?? 0
      const blurred = a.blur
        ? this.blurOf(from.tex, pw, ph, (a.blur / 100) * 0.03 * Math.max(pw, ph))
        : smooth > 0
          ? this.blurOf(from.tex, pw, ph, 0.004 * Math.max(pw, ph))
          : null
      gl.bindFramebuffer(gl.FRAMEBUFFER, last ? null : to.fbo)
      gl.viewport(last ? b : 0, last ? b : 0, pw, ph)
      this.drawArea(p, a, from.tex, a.id === opts.showArea, blurred)
      ;[from, to] = [to, from]
    }
    if (lens) this.drawLens(p, lens, from, b, pw, ph)
  }

  /** Lens blur, from this picture (pw × ph) to the canvas at (b, b): gathered small, then mixed in by how blurred. */
  private drawLens(
    p: EditParams,
    lens: EditParams['lensBlur'],
    from: { tex: WebGLTexture },
    b: number,
    pw: number,
    ph: number
  ): void {
    const gl = this.gl
    const radius = (lens.amount / 100) * LENS_MAX * Math.max(pw, ph)
    const k = Math.max(1, radius / LENS_RADIUS)
    const [bw, bh] = [Math.max(1, Math.round(pw / k)), Math.max(1, Math.round(ph / k))]
    const small = this.target(4, bw, bh, true)
    const geom = geometryMatrix(this.srcW, this.srcH, p)
    const depth = this.depthTex()!
    // read the full picture smoothly while gathering
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, from.tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.useProgram(this.lensProgram)
    gl.bindFramebuffer(gl.FRAMEBUFFER, small.fbo)
    gl.viewport(0, 0, bw, bh)
    gl.uniform1i(this.lensLoc.u_src, 0)
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, depth)
    gl.uniform1i(this.lensLoc.u_depth, 6)
    gl.uniformMatrix3fv(this.lensLoc.u_geom, false, geom)
    gl.uniform2f(this.lensLoc.u_px, 1 / bw, 1 / bh)
    gl.uniform3f(this.lensLoc.u_lens, lens.focus, radius / k, LENS_SHARP)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.useProgram(this.mixProgram)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(b, b, pw, ph)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, from.tex)
    gl.uniform1i(this.mixLoc.u_sharp, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, small.tex)
    gl.uniform1i(this.mixLoc.u_blurred, 1)
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, depth)
    gl.uniform1i(this.mixLoc.u_depth, 6)
    gl.uniformMatrix3fv(this.mixLoc.u_geom, false, geom)
    gl.uniform3f(this.mixLoc.u_lens, lens.focus, radius / k, LENS_SHARP)
    gl.uniform1f(this.mixLoc.u_scale, k)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, from.tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  }

  /**
   * This picture (w × h, stored like the area passes'), blurred by σ = `sigma` pixels: two passes of 13 taps, at a
   * size small enough that the taps stay close (blurring hides the lower resolution).
   */
  private blurOf(src: WebGLTexture, w: number, h: number, sigma: number): WebGLTexture {
    const gl = this.gl
    const k = Math.min(16, Math.max(1, sigma / 6))
    const [bw, bh] = [Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k))]
    const s = sigma / k / 3 // the taps' spacing, in pixels of the small picture
    const [A, B] = [this.target(2, bw, bh, true), this.target(3, bw, bh, true)]
    gl.useProgram(this.blurProgram)
    gl.viewport(0, 0, bw, bh)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform1i(this.blurLoc.u_src, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo)
    gl.bindTexture(gl.TEXTURE_2D, src)
    gl.uniform2f(this.blurLoc.u_step, s / bw, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindFramebuffer(gl.FRAMEBUFFER, B.fbo)
    gl.bindTexture(gl.TEXTURE_2D, A.tex)
    gl.uniform2f(this.blurLoc.u_step, 0, s / bh)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    return B.tex
  }

  /** A picture to draw into, w × h; smooth when read between its pixels (`linear`), else exact. */
  private target(
    i: number,
    w: number,
    h: number,
    linear = false
  ): { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number } {
    const gl = this.gl
    const t = this.ping[i]
    if (t && t.w === w && t.h === h) return t
    if (t) {
      gl.deleteTexture(t.tex)
      gl.deleteFramebuffer(t.fbo)
    }
    gl.activeTexture(gl.TEXTURE5)
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR : gl.NEAREST],
      [gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v)
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.ping[i] = { tex, fbo, w, h }
    return this.ping[i]
  }

  private drawArea(
    p: EditParams,
    a: EditParams['areas'][number],
    prev: WebGLTexture,
    overlay = false,
    blurred: WebGLTexture | null = null
  ): void {
    const gl = this.gl
    const L = this.areaLoc
    gl.useProgram(this.areaProgram)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, prev)
    gl.uniform1i(L.u_prev, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.low)
    gl.uniform1i(L.u_low, 1)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.areaMaskTex(a))
    gl.uniform1i(L.u_strokes, 2)
    gl.uniformMatrix3fv(L.u_geom, false, geometryMatrix(this.srcW, this.srcH, p))
    gl.uniform1i(L.u_kind, KINDS[a.kind])
    const g = a.gradient ?? { x1: 0, y1: 0, x2: 1, y2: 1 }
    gl.uniform4f(L.u_line, g.x1, g.y1, g.x2, g.y2)
    const r = a.radial ?? { cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.25, angle: 0, feather: 0.5 }
    gl.uniform4f(L.u_ellipse, r.cx, r.cy, r.rx, r.ry)
    gl.uniform2f(L.u_shape, (r.angle * Math.PI) / 180, r.feather)
    gl.uniform2f(L.u_srcPx, this.srcW, this.srcH)
    gl.uniform1i(L.u_invert, a.invert ? 1 : 0)
    const v = (k: keyof typeof a.adjust, div = 100): number => (a.adjust[k] ?? 0) / div
    gl.uniform1f(L.u_exposure, v('exposure', 1))
    gl.uniform1f(L.u_contrast, v('contrast'))
    gl.uniform1f(L.u_highlights, v('highlights'))
    gl.uniform1f(L.u_shadows, v('shadows'))
    gl.uniform1f(L.u_temp, v('temperature'))
    gl.uniform1f(L.u_tint, v('tint'))
    gl.uniform1f(L.u_saturation, v('saturation'))
    gl.uniform1f(L.u_clarity, v('clarity'))
    gl.uniform1f(L.u_smooth, a.blur ? 0 : v('smooth'))
    gl.uniform1i(L.u_overlay, overlay ? 1 : 0)
    const ai = a.kind === 'ai' ? this.aiMaskTex(a.id) : null
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, ai ?? this.areaMaskTex(a))
    gl.uniform1i(L.u_aiMask, 3)
    gl.uniform1i(L.u_hasAi, ai ? 1 : 0)
    gl.activeTexture(gl.TEXTURE4)
    gl.bindTexture(gl.TEXTURE_2D, blurred ?? prev)
    gl.uniform1i(L.u_blurred, 4)
    gl.uniform1i(L.u_hasBlur, blurred ? 1 : 0)
    const rc = a.replace && 'color' in a.replace ? a.replace.color : null
    const photo = a.replace && 'photo' in a.replace ? this.replacePhoto(a.replace.photo) : null
    gl.uniform1i(L.u_replaceMode, photo ? 3 : !rc ? 0 : rc === 'transparent' ? 2 : 1)
    gl.activeTexture(gl.TEXTURE7)
    gl.bindTexture(gl.TEXTURE_2D, photo?.tex ?? prev)
    gl.uniform1i(L.u_replaceImg, 7)
    if (photo) {
      // cover the finished picture, centred across and from the top down (skies are at the top)
      const [ow, oh] = [this.canvasAspect(p), 1]
      const ia = photo.w / photo.h
      const sx = ia > ow ? ow / ia : 1
      const sy = ia > ow ? 1 : ia / ow
      gl.uniform4f(L.u_cover, sx, sy * oh, (1 - sx) / 2, 0)
    } else gl.uniform4f(L.u_cover, 1, 1, 0, 0)
    const depth = this.depthTex()
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, depth ?? prev)
    gl.uniform1i(L.u_depth, 6)
    gl.uniform1i(L.u_hasDepth, depth ? 1 : 0)
    const d = a.depth ?? { from: 0, to: 1, feather: 0.1 }
    gl.uniform3f(L.u_band, d.from, d.to, d.feather)
    gl.uniform3f(
      L.u_replace,
      rc && rc !== 'transparent' ? parseInt(rc.slice(1, 3), 16) / 255 : 0,
      rc && rc !== 'transparent' ? parseInt(rc.slice(3, 5), 16) / 255 : 0,
      rc && rc !== 'transparent' ? parseInt(rc.slice(5, 7), 16) / 255 : 0
    )
    const c = a.color
    gl.uniform4f(
      L.u_recolor,
      c ? parseInt(c.hex.slice(1, 3), 16) / 255 : 0,
      c ? parseInt(c.hex.slice(3, 5), 16) / 255 : 0,
      c ? parseInt(c.hex.slice(5, 7), 16) / 255 : 0,
      c ? c.strength / 100 : 0
    )
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** How near each place in the photo is (white near), from the depth model; null while there is none. */
  setDepth(image: TexImageSource | null): void {
    if (this.depth?.tex) this.gl.deleteTexture(this.depth.tex)
    this.depth = image ? { image, tex: null, air: null } : null
  }

  /** The photo with camera shake fixed by the deblur model; null while there is none. */
  setDeblurred(image: TexImageSource | null): void {
    this.deblurred = image ? { image, version: ++this.colorizedVersion } : null
    this.retouchKey = NONE + 'changed'
  }

  /** The photo's faces restored by the restore model (transparent elsewhere); null while there are none. */
  setRestored(image: TexImageSource | null): void {
    this.restored = image ? { image, version: ++this.colorizedVersion } : null
    this.retouchKey = NONE + 'changed'
  }

  /** A library photo shown in areas that replace with it; null when it is no longer needed. */
  setReplacePhoto(media: number, image: TexImageSource | null): void {
    const had = this.replacePhotos.get(media)
    if (had?.image === image) return
    if (had?.tex) this.gl.deleteTexture(had.tex)
    if (image) this.replacePhotos.set(media, { image, tex: null })
    else this.replacePhotos.delete(media)
  }

  private replacePhoto(media: number): { tex: WebGLTexture; w: number; h: number } | null {
    const r = this.replacePhotos.get(media)
    if (!r) return null
    if (!r.tex) {
      this.gl.activeTexture(this.gl.TEXTURE7)
      r.tex = this.makeTexture(r.image)
    }
    const { width, height } = r.image as { width: number; height: number }
    return { tex: r.tex, w: width, h: height }
  }

  /** The finished photo's width over its height (without a border). */
  private canvasAspect(p: EditParams): number {
    const o = photoSize(this.srcW, this.srcH, p)
    return o.w / o.h
  }

  private depthTex(): WebGLTexture | null {
    if (!this.depth) return null
    if (!this.depth.tex) {
      this.gl.activeTexture(this.gl.TEXTURE6)
      this.depth.tex = this.makeTexture(this.depth.image)
    }
    return this.depth.tex
  }

  /**
   * The colour of the air far away, linear: the average of the brightest tenth of the farthest places (where haze is
   * thickest), from small copies of the photo and its depth.
   */
  private airColor(): [number, number, number] {
    if (!this.depth || !this.source) return [0.8, 0.85, 0.9]
    if (this.depth.air) return this.depth.air
    const S = 64
    const read = (img: TexImageSource): Uint8ClampedArray => {
      const c = new OffscreenCanvas(S, S)
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(img as CanvasImageSource, 0, 0, S, S)
      return g.getImageData(0, 0, S, S).data
    }
    const px = read(this.source)
    const near = read(this.depth.image)
    const order = Array.from({ length: S * S }, (_, i) => i).sort(
      (a, b) => near[a * 4] - near[b * 4]
    )
    const far = order.slice(0, Math.max(1, (S * S) / 10))
    const lum = (i: number): number =>
      px[i * 4] * 0.2126 + px[i * 4 + 1] * 0.7152 + px[i * 4 + 2] * 0.0722
    const bright = far.sort((a, b) => lum(b) - lum(a)).slice(0, Math.max(1, far.length / 10))
    const lin = (v: number): number => {
      const c = v / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }
    const air = [0, 1, 2].map(
      (k) => bright.reduce((s, i) => s + lin(px[i * 4 + k]), 0) / bright.length
    ) as [number, number, number]
    this.depth.air = air
    return air
  }

  /** How near the photo is at this place on the original photo (0–1, 1 nearest); null without depth. */
  nearnessAt(x: number, y: number): number | null {
    if (!this.depth) return null
    const c = new OffscreenCanvas(1, 1)
    const g = c.getContext('2d', { willReadFrequently: true })!
    const { width, height } = this.depth.image as { width: number; height: number }
    g.drawImage(
      this.depth.image as CanvasImageSource,
      Math.min(width - 1, Math.max(0, Math.floor(x * width))),
      Math.min(height - 1, Math.max(0, Math.floor(y * height))),
      1,
      1,
      0,
      0,
      1,
      1
    )
    return g.getImageData(0, 0, 1, 1).data[0] / 255
  }

  /** The photo coloured by the colourise model; null while there is none. */
  setColorized(image: TexImageSource | null): void {
    this.colorized = image ? { image, version: ++this.colorizedVersion } : null
    this.retouchKey = NONE + 'changed'
  }

  /** An erasure's patch (made by the erase model) and where it goes on the photo; null while there is none. */
  setErasure(
    id: string,
    patch: { image: TexImageSource; box: { x: number; y: number; w: number; h: number } } | null
  ): void {
    if (patch) this.patches.set(id, patch)
    else this.patches.delete(id)
    this.retouchKey = NONE + 'changed' // drawn again with the next render
  }

  /** An AI area's mask (where its parts are, white, the photo's shape); null while there is none. */
  setAreaMask(areaId: string, img: TexImageSource | null): void {
    const had = this.aiMasks.get(areaId)
    if (had?.img === img) return
    if (had?.tex) this.gl.deleteTexture(had.tex)
    if (img) this.aiMasks.set(areaId, { img, tex: null })
    else this.aiMasks.delete(areaId)
  }

  private aiMaskTex(id: string): WebGLTexture | null {
    const m = this.aiMasks.get(id)
    if (!m) return null
    if (!m.tex) {
      this.gl.activeTexture(this.gl.TEXTURE3)
      m.tex = this.makeTexture(m.img)
    }
    return m.tex
  }

  /** Where the brush added to (red) or took away from (green) an area, on the whole photo. */
  private areaMaskTex(a: EditParams['areas'][number]): WebGLTexture {
    const gl = this.gl
    const key = JSON.stringify(a.strokes)
    const had = this.areaMasks.get(a.id)
    if (had && had.key === key) return had.tex
    if (had) gl.deleteTexture(had.tex)
    gl.activeTexture(gl.TEXTURE2)
    const empty = !a.strokes.add.length && !a.strokes.remove.length
    const tex = this.makeTexture(
      empty ? new ImageData(1, 1) : areaMask(a.strokes.add, a.strokes.remove, this.srcW, this.srcH)
    )
    this.areaMasks.set(a.id, { key, tex })
    return tex
  }

  /** The main pass: the photo with its geometry, light, colour and detail, into the current viewport. */
  private drawMain(p: EditParams): void {
    const gl = this.gl
    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.effectOf(p) && this.passTex ? this.passTex : this.texture)
    gl.uniform1i(this.loc.u_src, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.low)
    gl.uniform1i(this.loc.u_low, 1)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.mask)
    gl.uniform1i(this.loc.u_mask, 2)
    this.bindCurves(p)
    gl.uniform3fv(
      this.loc.u_hsl,
      new Float32Array(HUES.flatMap((k) => [p.hsl[k].h / 100, p.hsl[k].s / 100, p.hsl[k].l / 100]))
    )
    gl.uniform2f(this.loc.u_srcPx, this.srcW, this.srcH)
    const step = Math.max(1, Math.max(this.srcW, this.srcH) / DETAIL_SIDE)
    gl.uniform2f(this.loc.u_step, step / this.srcW, step / this.srcH)
    gl.uniformMatrix3fv(this.loc.u_geom, false, geometryMatrix(this.srcW, this.srcH, p))
    gl.uniform1f(this.loc.u_exposure, p.exposure)
    gl.uniform1f(this.loc.u_contrast, p.contrast / 100)
    gl.uniform1f(this.loc.u_highlights, p.highlights / 100)
    gl.uniform1f(this.loc.u_shadows, p.shadows / 100)
    gl.uniform1f(this.loc.u_temp, p.temperature / 100)
    gl.uniform1f(this.loc.u_tint, p.tint / 100)
    gl.uniform1f(this.loc.u_vibrance, p.vibrance / 100)
    gl.uniform1f(this.loc.u_saturation, p.saturation / 100)
    gl.uniform1f(this.loc.u_whites, p.whites / 100)
    gl.uniform1f(this.loc.u_blacks, p.blacks / 100)
    gl.uniform1f(this.loc.u_clarity, p.clarity / 100)
    gl.uniform1f(this.loc.u_sharpness, p.sharpness / 100)
    gl.uniform1f(this.loc.u_noise, p.noise / 100)
    gl.uniform1f(this.loc.u_vignette, p.vignette / 100)
    gl.uniform2f(this.loc.u_grain, p.grain.amount / 100, step * (1 + p.grain.size / 25))
    const depth = p.haze ? this.depthTex() : null
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, depth ?? this.low)
    gl.uniform1i(this.loc.u_depth, 6)
    gl.uniform1f(this.loc.u_haze, depth ? p.haze / 100 : 0)
    if (depth) {
      const air = this.airColor()
      // fog is the air's colour, lightened: thick haze is pale
      const fog = air.map((v) => v + (1 - v) * 0.45)
      gl.uniform3fv(this.loc.u_air, p.haze > 0 ? fog : air)
    } else gl.uniform3f(this.loc.u_air, 0, 0, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** The curves as a 256×1 lookup: the master curve, then each channel's. */
  private bindCurves(p: EditParams): void {
    const gl = this.gl
    const key = JSON.stringify(p.curves)
    gl.activeTexture(gl.TEXTURE4)
    if (key !== this.curvesKey || !this.curvesTex) {
      this.curvesKey = key
      const all = curveLut(p.curves.rgb)
      const ch = [curveLut(p.curves.r), curveLut(p.curves.g), curveLut(p.curves.b)]
      const data = new Uint8Array(256 * 4)
      for (let i = 0; i < 256; i++) {
        for (let k = 0; k < 3; k++) data[i * 4 + k] = ch[k][all[i]]
        data[i * 4 + 3] = 255
      }
      if (this.curvesTex) gl.deleteTexture(this.curvesTex)
      this.curvesTex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, this.curvesTex)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    } else gl.bindTexture(gl.TEXTURE_2D, this.curvesTex)
    gl.uniform1i(this.loc.u_curves, 4)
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
      throw new Error(
        'This computer’s graphics couldn’t render an image this large. Choose a smaller size.'
      )
  }

  dispose(): void {
    if (this.texture) this.gl.deleteTexture(this.texture)
    if (this.low) this.gl.deleteTexture(this.low)
    if (this.mask) this.gl.deleteTexture(this.mask)
    if (this.curvesTex) this.gl.deleteTexture(this.curvesTex)
    for (const t of this.ping) {
      if (!t) continue // a slot not used (lens blur's is after the area blur's)
      this.gl.deleteTexture(t.tex)
      this.gl.deleteFramebuffer(t.fbo)
    }
    for (const m of this.areaMasks.values()) this.gl.deleteTexture(m.tex)
    for (const m of this.aiMasks.values()) if (m.tex) this.gl.deleteTexture(m.tex)
    if (this.depth?.tex) this.gl.deleteTexture(this.depth.tex)
    for (const r of this.replacePhotos.values()) if (r.tex) this.gl.deleteTexture(r.tex)
    if (this.styledTex) this.gl.deleteTexture(this.styledTex)
    if (this.passTex) this.gl.deleteTexture(this.passTex)
    if (this.passFbo) this.gl.deleteFramebuffer(this.passFbo)
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
