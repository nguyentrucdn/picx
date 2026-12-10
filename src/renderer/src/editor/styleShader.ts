/**
 * The style pass: the (retouched) photo in, the photo in its style out, at the photo's own size, before light, colour
 * and detail. u_effect: 0 none, 1 AI (u_styled, made by a model), 2 cartoon, 3 sketch, 4 oil paint, 5 comic dots,
 * 6 pixel art. Sizes are in u_px, one "detail pixel" (1/2400 of the long side), so previews and exports look alike.
 * Output rows are flipped (uv.y = 1 − v_uv.y) because a framebuffer's first row is the bottom one.
 */
export const STYLE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform sampler2D u_styled;
uniform int u_effect;
uniform float u_strength;
uniform vec2 u_px;
in vec2 v_uv;
out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 px(vec2 uv) { return texture(u_src, clamp(uv, 0.0, 1.0)).rgb; }
float lum(vec3 c) { return dot(c, LUMA); }

// neighbours that look alike are averaged, so edges stay
vec3 smoothed(vec2 uv, float spread, float step) {
  vec3 c = px(uv);
  vec3 sum = c;
  float total = 1.0;
  for (int y = -3; y <= 3; y++)
    for (int x = -3; x <= 3; x++) {
      if (x == 0 && y == 0) continue;
      vec3 n = px(uv + vec2(x, y) * u_px * step);
      float d = distance(n, c) / spread;
      float w = exp(-d * d - float(x * x + y * y) / 8.0);
      sum += n * w;
      total += w;
    }
  return sum / total;
}

float edges(vec2 uv, float step) {
  vec2 s = u_px * step;
  float tl = lum(px(uv + vec2(-s.x, -s.y))), t = lum(px(uv + vec2(0.0, -s.y))), tr = lum(px(uv + vec2(s.x, -s.y)));
  float l = lum(px(uv + vec2(-s.x, 0.0))), r = lum(px(uv + vec2(s.x, 0.0)));
  float bl = lum(px(uv + vec2(-s.x, s.y))), b = lum(px(uv + vec2(0.0, s.y))), br = lum(px(uv + vec2(s.x, s.y)));
  float gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
  float gy = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
  return length(vec2(gx, gy));
}

vec3 cartoon(vec2 uv) {
  vec3 c = smoothed(uv, 0.12, 2.0);
  c = floor(c * 6.0 + 0.5) / 6.0;
  float line = smoothstep(0.25, 0.5, edges(uv, 2.0));
  return mix(c, vec3(0.08), line);
}

vec3 sketch(vec2 uv) {
  float g = lum(px(uv));
  float blur = 0.0;
  for (int y = -3; y <= 3; y++)
    for (int x = -3; x <= 3; x++) blur += lum(px(uv + vec2(x, y) * u_px * 3.0));
  blur /= 49.0;
  // colour dodge of the grey photo with its blurred negative: only lines stay dark
  float v = clamp(g / max(blur, 0.02), 0.0, 1.0);
  v = pow(v, 3.0);
  return vec3(v) * vec3(1.0, 0.985, 0.95);
}

vec3 oil(vec2 uv) {
  vec3 mean[4];
  vec3 sq[4];
  for (int k = 0; k < 4; k++) { mean[k] = vec3(0.0); sq[k] = vec3(0.0); }
  for (int y = 0; y <= 4; y++)
    for (int x = 0; x <= 4; x++) {
      vec2 o = vec2(x, y) * u_px * 2.0;
      vec3 a = px(uv + vec2(-o.x, -o.y)), b = px(uv + vec2(o.x, -o.y)), c = px(uv + vec2(-o.x, o.y)), d = px(uv + o);
      mean[0] += a; sq[0] += a * a;
      mean[1] += b; sq[1] += b * b;
      mean[2] += c; sq[2] += c * c;
      mean[3] += d; sq[3] += d * d;
    }
  vec3 best = vec3(0.0);
  float least = 1e9;
  for (int k = 0; k < 4; k++) {
    vec3 m = mean[k] / 25.0;
    vec3 v = sq[k] / 25.0 - m * m;
    float s = v.r + v.g + v.b;
    if (s < least) { least = s; best = m; }
  }
  return best;
}

vec3 dots(vec2 uv) {
  float cell = 10.0;
  // a 45° grid, in detail pixels
  vec2 p = uv / u_px;
  mat2 rot = mat2(0.7071, -0.7071, 0.7071, 0.7071);
  vec2 q = rot * p / cell;
  vec2 centre = (floor(q) + 0.5) * cell;
  vec2 back = transpose(rot) * centre * u_px;
  vec3 c = px(back);
  c = floor(c * 4.0 + 0.5) / 4.0;
  float r = sqrt(1.0 - lum(c)) * 0.62;
  float d = distance(fract(q), vec2(0.5));
  float ink = 1.0 - smoothstep(r - 0.06, r + 0.06, d);
  vec3 paper = mix(vec3(1.0, 0.98, 0.93), c, 0.3);
  return mix(paper, c * 0.8, ink);
}

vec3 pixelArt(vec2 uv) {
  vec2 b = u_px * 30.0;
  vec2 q = (floor(uv / b) + 0.5) * b;
  vec3 c = (px(q + b * vec2(-0.25, -0.25)) + px(q + b * vec2(0.25, -0.25)) + px(q + b * vec2(-0.25, 0.25)) + px(q + b * vec2(0.25, 0.25))) / 4.0;
  return floor(c * 5.0 + 0.5) / 5.0;
}

void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec3 base = px(uv);
  vec3 s = base;
  if (u_effect == 1) s = texture(u_styled, uv).rgb;
  else if (u_effect == 2) s = cartoon(uv);
  else if (u_effect == 3) s = sketch(uv);
  else if (u_effect == 4) s = oil(uv);
  else if (u_effect == 5) s = dots(uv);
  else if (u_effect == 6) s = pixelArt(uv);
  outColor = vec4(mix(base, clamp(s, 0.0, 1.0), u_strength), 1.0);
}`

export const EFFECTS: Record<string, number> = {
  'fx-cartoon': 2,
  'fx-sketch': 3,
  'fx-oil': 4,
  'fx-dots': 5,
  'fx-pixel': 6
}
