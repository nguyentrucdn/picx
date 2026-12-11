/**
 * One area's pass: the picture so far in, the same picture with the area's adjustments mixed in by the area's mask
 * out. Position-dependent work uses v_uv (the finished photo, top-left 0,0) mapped to the original photo through
 * u_geom; the picture so far is read at (x, 1 − y) because a framebuffer's first row is the bottom one. u_kind −1 copies.
 */
export const AREA_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_prev;
uniform sampler2D u_strokes; // red: added by the brush, green: taken away
uniform sampler2D u_aiMask;  // an AI area: where its parts are (red), on the original photo
uniform bool u_hasAi;        // false while the mask is not there (being made, or its model is missing)
uniform vec4 u_recolor;      // the colour to move toward, and how far (0–1)
uniform sampler2D u_blurred; // the picture so far, blurred (read like u_prev)
uniform bool u_hasBlur;
uniform int u_replaceMode;   // 0 none, 1 a colour, 2 transparent, 3 another photo
uniform vec3 u_replace;
uniform sampler2D u_replaceImg; // mode 3: the photo shown in the area, covering the finished picture
uniform vec4 u_cover;        // where: its uv = v_uv * u_cover.xy + u_cover.zw
uniform sampler2D u_depth;   // how near each place is (red: 1 near), on the original photo
uniform bool u_hasDepth;
uniform vec3 u_band;         // a depth area: from, to (0 near … 1 far) and the soft edge
uniform sampler2D u_low;     // the photo, small and blurred (for clarity)
uniform mat3 u_geom;
uniform int u_kind;          // −1 copy, 0 gradient, 1 radial, 2 brush only, 3 AI, 4 depth
uniform vec4 u_line;         // gradient: from (x1, y1) to (x2, y2), photo 0–1
uniform vec4 u_ellipse;      // radial: centre, radii (fractions of the long side)
uniform vec2 u_shape;        // radial: angle (radians), feather 0–1
uniform vec2 u_srcPx;
uniform bool u_invert;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_temp;
uniform float u_tint;
uniform float u_saturation;
uniform float u_clarity;
uniform float u_smooth;      // 0–1: soften fine detail toward u_blurred, keeping edges
uniform bool u_overlay;       // tint the area red, to show where it is
in vec2 v_uv;
out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 tone(vec3 c, float amount, float mask) {
  float d = amount * 0.35 * mask;
  return d > 0.0 ? c + d * (1.0 - c) : c + d * c;
}

float shape(vec2 uv) {
  vec2 p = uv * u_srcPx;
  if (u_kind == 0) {
    vec2 a = u_line.xy * u_srcPx;
    vec2 b = u_line.zw * u_srcPx;
    vec2 ab = b - a;
    float t = dot(p - a, ab) / max(dot(ab, ab), 1e-6);
    return 1.0 - smoothstep(0.0, 1.0, t);
  }
  if (u_kind == 1) {
    float L = max(u_srcPx.x, u_srcPx.y);
    vec2 d = (p - u_ellipse.xy * u_srcPx) / L;
    float c = cos(u_shape.x), s = sin(u_shape.x);
    d = vec2(c * d.x + s * d.y, -s * d.x + c * d.y) / max(u_ellipse.zw, vec2(1e-4));
    float r = length(d);
    float f = max(u_shape.y, 0.01);
    return 1.0 - smoothstep(1.0 - f, 1.0, r);
  }
  if (u_kind == 3 && u_hasAi) return texture(u_aiMask, uv).r;
  if (u_kind == 4 && u_hasDepth) {
    float far = 1.0 - texture(u_depth, uv).r;
    float f = max(u_band.z, 0.002);
    float lo = u_band.x <= 0.0 ? 1.0 : smoothstep(u_band.x - f, u_band.x + f, far);
    float hi = u_band.y >= 1.0 ? 1.0 : 1.0 - smoothstep(u_band.y - f, u_band.y + f, far);
    return lo * hi;
  }
  return 0.0;
}

void main() {
  vec2 here = vec2(v_uv.x, 1.0 - v_uv.y);
  vec4 cp = texture(u_prev, here);
  vec3 c = cp.rgb;
  float alpha = cp.a;
  if (u_kind < 0) { outColor = cp; return; }
  vec3 q = u_geom * vec3(v_uv, 1.0);
  vec2 uv = q.xy / q.z;
  float m = shape(uv);
  if (u_invert) m = 1.0 - m;
  vec2 brush = texture(u_strokes, uv).rg;
  m = clamp(max(m, brush.r) * (1.0 - brush.g), 0.0, 1.0);
  if (m <= 0.0) { outColor = cp; return; }

  vec3 a = u_hasBlur && u_smooth <= 0.0 ? texture(u_blurred, here).rgb : c;
  if (u_smooth > 0.0 && u_hasBlur) {
    // skin: the blurred picture where it differs only a little (pores, small marks), not across edges (eyes, lips)
    vec3 soft = texture(u_blurred, here).rgb;
    float diff = distance(c, soft);
    a = mix(c, soft, u_smooth * (1.0 - smoothstep(0.04, 0.16, diff)));
  }
  // another photo: the area's adjustments then work on it (to match its light to this photo's)
  if (u_replaceMode == 3) a = texture(u_replaceImg, v_uv * u_cover.xy + u_cover.zw).rgb;
  if (u_clarity != 0.0 && u_replaceMode != 3) {
    float l = dot(a, LUMA);
    float around = dot(texture(u_low, uv).rgb, LUMA);
    a += (l - around) * u_clarity * 0.6 * (1.0 - pow(abs(2.0 * clamp(l, 0.0, 1.0) - 1.0), 2.0));
  }
  a = toLinear(clamp(a, 0.0, 1.0));
  a *= vec3(1.0 + 0.25 * u_temp, 1.0 - 0.15 * u_tint, 1.0 - 0.25 * u_temp);
  a *= exp2(u_exposure);
  a = clamp(toSrgb(a), 0.0, 1.0);
  float l = dot(a, LUMA);
  a = tone(a, u_shadows, 1.0 - smoothstep(0.0, 0.5, l));
  a = tone(a, u_highlights, smoothstep(0.5, 1.0, l));
  if (u_contrast > 0.0) a = mix(a, a * a * (3.0 - 2.0 * a), u_contrast);
  else a = mix(a, 0.5 + (a - 0.5) * 0.5, -u_contrast);
  a = mix(vec3(dot(a, LUMA)), a, 1.0 + u_saturation);
  if (u_recolor.a > 0.0) {
    // the chosen colour at this pixel's own lightness, so folds and shading stay; kept in range by greying it
    float l = clamp(dot(a, LUMA), 0.0, 1.0);
    vec3 t = u_recolor.rgb;
    vec3 rec = t * (l / max(dot(t, LUMA), 0.04));
    float over = max(max(rec.r, rec.g), rec.b);
    if (over > 1.0) rec = mix(vec3(l), rec, (1.0 - l) / max(over - l, 1e-4));
    a = mix(a, rec, u_recolor.a);
  }
  if (u_replaceMode == 1) a = u_replace;
  vec3 o = mix(c, clamp(a, 0.0, 1.0), m);
  if (u_overlay) o = mix(o, vec3(1.0, 0.15, 0.1), 0.45 * m);
  outColor = vec4(o, u_replaceMode == 2 && !u_overlay ? alpha * (1.0 - m) : alpha);
}`

/**
 * One direction of a Gaussian blur (13 taps over ±2σ, u_step apart): from a picture stored like the area pass's
 * (read at (x, 1 − y)) into another stored the same way.
 */
export const BLUR_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform vec2 u_step;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec2 t = vec2(v_uv.x, 1.0 - v_uv.y);
  vec4 s = vec4(0.0);
  float w = 0.0;
  for (int i = -6; i <= 6; i++) {
    float k = exp(-0.5 * float(i * i) / 9.0);
    s += texture(u_src, t + u_step * float(i)) * k;
    w += k;
  }
  outColor = s / w;
}`

/**
 * Lens blur, first pass, at a reduced size: each pixel gathers the picture around it over a disc as wide as its blur.
 * A neighbour counts only if its own blur reaches this pixel, so things in focus never spread into the blur around
 * them. Blur radius (in pixels of this pass) comes from how far each place's distance is from the focus. Reads and
 * writes pictures stored like the area passes (read at (x, 1 − y)).
 */
export const LENS_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform sampler2D u_depth;
uniform mat3 u_geom;
uniform vec2 u_px;      // one pixel of this pass, in uv
uniform vec3 u_lens;    // focus distance (0 near … 1 far), the largest radius (pixels of this pass), how wide the sharp band is
in vec2 v_uv;
out vec4 outColor;
float radiusAt(vec2 at) {
  vec3 q = u_geom * vec3(at, 1.0);
  float far = 1.0 - texture(u_depth, q.xy / q.z).r;
  return u_lens.y * smoothstep(u_lens.z, u_lens.z + 0.35, abs(far - u_lens.x));
}
void main() {
  vec2 t = vec2(v_uv.x, 1.0 - v_uv.y);
  float r = radiusAt(v_uv);
  vec3 sum = texture(u_src, t).rgb;
  float total = 1.0;
  const int N = 64;
  for (int i = 1; i < N; i++) {
    // a golden-angle spiral: even cover of the disc
    float d = sqrt(float(i) / float(N)) * u_lens.y;
    if (d > r + 1.0) continue;
    float a = float(i) * 2.39996323;
    vec2 off = vec2(cos(a), sin(a)) * d * u_px;
    float rs = radiusAt(v_uv + off);
    float w = clamp(rs - d + 1.0, 0.0, 1.0) * clamp(r - d + 1.0, 0.0, 1.0);
    sum += texture(u_src, t + vec2(off.x, -off.y)).rgb * w;
    total += w;
  }
  outColor = vec4(sum / total, 1.0);
}`

/**
 * Lens blur, second pass, at full size: the sharp picture where things are in focus, the blurred one by how much
 * each place is blurred. The sharp picture is read like the area passes'; the blurred one likewise.
 */
export const LENS_MIX_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_sharp;
uniform sampler2D u_blurred;
uniform sampler2D u_depth;
uniform mat3 u_geom;
uniform vec3 u_lens;    // as in the first pass; y in pixels of the first pass
uniform float u_scale;  // pixels of this pass per pixel of the first
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec2 t = vec2(v_uv.x, 1.0 - v_uv.y);
  vec4 sharp = texture(u_sharp, t);
  vec3 q = u_geom * vec3(v_uv, 1.0);
  float far = 1.0 - texture(u_depth, q.xy / q.z).r;
  float r = u_lens.y * u_scale * smoothstep(u_lens.z, u_lens.z + 0.35, abs(far - u_lens.x));
  float k = smoothstep(0.5, 1.5 * max(u_scale, 1.0), r);
  outColor = vec4(mix(sharp.rgb, texture(u_blurred, t).rgb, k), sharp.a);
}`
