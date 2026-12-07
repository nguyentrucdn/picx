export const VERTEX = `#version 300 es
out vec2 v_uv;
void main() {
  // Full-screen triangle; v_uv (0,0) is the top-left of the output.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`

/**
 * Order: geometry → sRGB→linear → white balance → exposure → sRGB → shadows/highlights → contrast →
 * vibrance → saturation → clamp. Adjustment uniforms are normalised to [-1, 1] (exposure in EV).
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

void main() {
  vec2 uv = (u_geom * vec3(v_uv, 1.0)).xy;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 c = toLinear(texture(u_src, uv).rgb);
  c *= vec3(1.0 + 0.25 * u_temp, 1.0 - 0.15 * u_tint, 1.0 - 0.25 * u_temp);
  c *= exp2(u_exposure);
  c = clamp(toSrgb(c), 0.0, 1.0);

  float l = dot(c, LUMA);
  c = tone(c, u_shadows, 1.0 - smoothstep(0.0, 0.5, l));
  c = tone(c, u_highlights, smoothstep(0.5, 1.0, l));

  if (u_contrast > 0.0) {
    c = mix(c, c * c * (3.0 - 2.0 * c), u_contrast);
  } else {
    c = mix(c, 0.5 + (c - 0.5) * 0.5, -u_contrast);
  }

  l = dot(c, LUMA);
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  c = mix(vec3(l), c, 1.0 + u_vibrance * (1.0 - sat));
  c = mix(vec3(dot(c, LUMA)), c, 1.0 + u_saturation);
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`
