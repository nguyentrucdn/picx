export const VERTEX = `#version 300 es
out vec2 v_uv;
void main() {
  // Full-screen triangle; v_uv (0,0) is the top-left of the output.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`

/**
 * Order: geometry → noise and sharpness → clarity → sRGB→linear → haze → white balance → exposure → sRGB → shadows/highlights → contrast →
 * whites/blacks → vibrance → saturation → vignette → clamp. Adjustment uniforms are normalised to [-1, 1] (exposure in EV).
 */
export const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform mat3 u_geom;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_temp;
uniform float u_tint;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_whites;
uniform float u_blacks;
uniform float u_clarity;
uniform float u_sharpness;
uniform float u_noise;
uniform float u_vignette;
uniform sampler2D u_mask; // brush: red lightens, green darkens
uniform sampler2D u_low; // the photo, tiny and blurred
uniform vec2 u_step;    // one detail step, in source UV
uniform sampler2D u_curves; // 256×1: the curves, master then per channel
uniform vec3 u_hsl[8];  // hue, saturation, brightness shifts per hue (−1…1): red, orange, yellow, green, aqua, blue, purple, magenta
uniform vec2 u_grain;   // amount 0–1, cell size in source UV (x)
uniform vec2 u_srcPx;   // the photo's size in pixels
uniform sampler2D u_depth; // how near each place is (red: 1 near, 0 far), on the original photo
uniform float u_haze;   // −1 clears haze, +1 adds fog; 0 off (or no depth yet)
uniform vec3 u_air;     // the colour of the air far away (linear)
in vec2 v_uv;
out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 tone(vec3 c, float amount, float mask) {
  float d = amount * 0.35 * mask;
  return d > 0.0 ? c + d * (1.0 - c) : c + d * c;
}

const float HUE_AT[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 225.0, 270.0, 315.0);

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
float hueDist(float a, float b) {
  float d = abs(a - b);
  return min(d, 360.0 - d);
}
// colour by hue: each hue's shifts, weighted by how near the pixel's hue is (fading out toward its neighbours)
vec3 byHue(vec3 c) {
  vec3 hsv = rgb2hsv(c);
  if (hsv.y < 0.002) return c;
  float hue = hsv.x * 360.0;
  vec3 shift = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < 8; i++) {
    float gap = 0.5 * (hueDist(HUE_AT[i], HUE_AT[(i + 7) % 8]) + hueDist(HUE_AT[i], HUE_AT[(i + 1) % 8]));
    float w = smoothstep(1.0, 0.35, hueDist(hue, HUE_AT[i]) / gap); // full near the hue, fading out toward its neighbours
    shift += w * u_hsl[i];
    total += w;
  }
  if (total <= 0.0) return c;
  shift /= max(total, 1.0);
  hsv.x = fract(hsv.x + shift.x * 30.0 / 360.0 + 1.0);
  hsv.y = clamp(hsv.y * (1.0 + shift.y), 0.0, 1.0);
  vec3 o = hsv2rgb(hsv);
  // brightness: toward white or black, in proportion to how colourful the pixel is
  float k = shift.z * min(1.0, hsv.y * 2.0) * 0.5;
  return k > 0.0 ? mix(o, vec3(1.0), k) : mix(o, vec3(0.0), -k);
}
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 detail(vec2 uv) {
  vec3 c = texture(u_src, uv).rgb;
  if (u_noise > 0.0) {
    // average the neighbours that look alike, so edges stay
    vec3 sum = c;
    float total = 1.0;
    float spread = 0.02 + 0.13 * u_noise;
    for (int y = -2; y <= 2; y++)
      for (int x = -2; x <= 2; x++) {
        if (x == 0 && y == 0) continue;
        vec3 n = texture(u_src, uv + vec2(x, y) * u_step).rgb;
        float d = distance(n, c) / spread;
        float w = exp(-d * d - float(x * x + y * y) / 6.0);
        sum += n * w;
        total += w;
      }
    c = mix(c, sum / total, min(1.0, u_noise * 1.5));
  }
  if (u_sharpness > 0.0) {
    vec3 near = (texture(u_src, uv + vec2(u_step.x, 0.0)).rgb + texture(u_src, uv - vec2(u_step.x, 0.0)).rgb +
                 texture(u_src, uv + vec2(0.0, u_step.y)).rgb + texture(u_src, uv - vec2(0.0, u_step.y)).rgb) / 4.0;
    c += dot(c - near, LUMA) * 2.0 * u_sharpness;
  }
  if (u_clarity != 0.0) {
    float l = dot(c, LUMA);
    float around = dot(texture(u_low, uv).rgb, LUMA);
    // strongest in the midtones, so nothing burns out
    c += (l - around) * u_clarity * 0.6 * (1.0 - pow(abs(2.0 * clamp(l, 0.0, 1.0) - 1.0), 2.0));
  }
  return clamp(c, 0.0, 1.0);
}

void main() {
  vec3 q = u_geom * vec3(v_uv, 1.0);
  vec2 uv = q.xy / q.z;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 c = toLinear(detail(uv));
  if (u_haze != 0.0) {
    // light through air: what is far away keeps exp(−k·distance) of its own light, the rest is the air's
    float far = 1.0 - texture(u_depth, uv).r;
    if (u_haze > 0.0) c = mix(c, u_air, 1.0 - exp(-2.0 * u_haze * far * far));
    else {
      // at most 1 / 0.6 of the difference from the air: further makes skies black-blue and shadows crushed
      float t = 1.0 + 0.4 * u_haze * far * far;
      c = max((c - u_air) / t + u_air, 0.0);
    }
  }
  c *= vec3(1.0 + 0.25 * u_temp, 1.0 - 0.15 * u_tint, 1.0 - 0.25 * u_temp);
  vec2 brush = texture(u_mask, uv).rg;
  c *= exp2(u_exposure + 1.6 * (brush.r - brush.g));
  c = clamp(toSrgb(c), 0.0, 1.0);

  float l = dot(c, LUMA);
  c = tone(c, u_shadows, 1.0 - smoothstep(0.0, 0.5, l));
  c = tone(c, u_highlights, smoothstep(0.5, 1.0, l));

  if (u_contrast > 0.0) {
    c = mix(c, c * c * (3.0 - 2.0 * c), u_contrast);
  } else {
    c = mix(c, 0.5 + (c - 0.5) * 0.5, -u_contrast);
  }

  // where black and white sit: blacks up lifts the dark end, whites up brightens the light end
  float lo = -0.15 * u_blacks;
  float hi = 1.0 - 0.2 * u_whites;
  c = clamp((c - lo) / (hi - lo), 0.0, 1.0);

  l = dot(c, LUMA);
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  c = mix(vec3(l), c, 1.0 + u_vibrance * (1.0 - sat));
  c = mix(vec3(dot(c, LUMA)), c, 1.0 + u_saturation);
  c = clamp(c, 0.0, 1.0);
  c = byHue(c);
  c = vec3(texture(u_curves, vec2(c.r * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).r,
           texture(u_curves, vec2(c.g * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).g,
           texture(u_curves, vec2(c.b * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).b);
  if (u_grain.x > 0.0) {
    vec2 cell = floor(uv * u_srcPx / max(u_grain.y, 1.0));
    float n = (hash(cell) + hash(cell + 17.0) - 1.0);
    c += n * u_grain.x * 0.22 * (1.0 - 0.6 * abs(dot(c, LUMA) - 0.5) * 2.0);
  }
  if (u_vignette != 0.0) {
    float edge = smoothstep(0.35, 1.0, length(v_uv - 0.5) / 0.7071);
    c = u_vignette < 0.0 ? c * (1.0 + 0.85 * u_vignette * edge) : mix(c, vec3(1.0), 0.85 * u_vignette * edge);
  }
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`
