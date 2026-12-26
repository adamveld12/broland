// A mesh that shows a picture of its own, unlit: gauges, a map, a television.
// The engine's frame.wgsl and lighting WGSL are prepended.

@group(1) @binding(0) var<uniform> model: mat4x4f; // model to camera-relative surface axes
@group(1) @binding(1) var picture: texture_2d<f32>;
@group(1) @binding(2) var smoothed: sampler;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs(@location(0) position: vec3f, @location(1) uv: vec2f) -> Varyings {
  return Varyings(frame.viewProj * (model * vec4f(position, 1.0)), uv);
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  // The engine multiplies the scene by the exposure, about 1 by day and 10 at night:
  // divide it out, so that the picture does not depend on the light, and dim it as
  // the eye gets used to the dark.
  let dim = clamp(pow(sky_u.exposure / 1.1, -0.35), 0.45, 1.0);
  return vec4f(textureSample(picture, smoothed, in.uv).rgb * dim / sky_u.exposure, 1.0);
}
