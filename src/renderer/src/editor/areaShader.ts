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
uniform int u_replaceMode;   // 0 none, 1 a colour, 2 transparent
uniform vec3 u_replace;
uniform sampler2D u_low;     // the photo, small and blurred (for clarity)
uniform mat3 u_geom;
uniform int u_kind;          // −1 copy, 0 gradient, 1 radial, 2 brush only, 3 AI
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

  vec3 a = u_hasBlur ? texture(u_blurred, here).rgb : c;
  if (u_clarity != 0.0) {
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
