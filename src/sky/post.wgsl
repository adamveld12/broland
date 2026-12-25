// Bloom chain and tone mapping to the output.
@group(0) @binding(0) var<uniform> sky_u: sky_Uniforms;
@group(0) @binding(1) var sky_sampler: sampler;
@group(0) @binding(2) var sky_source: texture_2d<f32>;
@group(0) @binding(3) var sky_bloom: texture_2d<f32>;
// Named by common.wgsl; no entry point here reaches it.
@group(0) @binding(4) var sky_transmittance: texture_2d<f32>;

override sky_ENCODE: bool = true;

struct sky_Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f }

@vertex
fn sky_fullscreen(@builtin(vertex_index) i: u32) -> sky_Vertex {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return sky_Vertex(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
}

fn sky_tap(uv: vec2f) -> vec3f {
  return textureSampleLevel(sky_source, sky_sampler, uv, 0.0).rgb;
}

@fragment
fn sky_down(in: sky_Vertex) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(sky_source));
  var c = sky_tap(in.uv) * 4.0;
  c += sky_tap(in.uv + vec2f(-t.x, -t.y)) + sky_tap(in.uv + vec2f(t.x, -t.y));
  c += sky_tap(in.uv + vec2f(-t.x, t.y)) + sky_tap(in.uv + vec2f(t.x, t.y));
  // Capped so the sun disc gives a halo rather than washing out the frame.
  return vec4f(min(c / 8.0, vec3f(120.0 / max(sky_u.exposure, 1.0))), 1.0);
}

// Blended additively onto the next larger level.
@fragment
fn sky_up(in: sky_Vertex) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(sky_source));
  var c = sky_tap(in.uv) * 4.0;
  c += (sky_tap(in.uv + vec2f(t.x, 0.0)) + sky_tap(in.uv - vec2f(t.x, 0.0))
    + sky_tap(in.uv + vec2f(0.0, t.y)) + sky_tap(in.uv - vec2f(0.0, t.y))) * 2.0;
  c += sky_tap(in.uv + t) + sky_tap(in.uv - t) + sky_tap(in.uv + vec2f(t.x, -t.y)) + sky_tap(in.uv + vec2f(-t.x, t.y));
  return vec4f(c / 16.0, 1.0);
}

override sky_LEVELS: f32 = 5.0;

// Stephen Hill's fit of the ACES reference and output transforms.
fn sky_aces(c: vec3f) -> vec3f {
  let input = mat3x3f(
    0.59719, 0.07600, 0.02840,
    0.35458, 0.90834, 0.13383,
    0.04823, 0.01566, 0.83777);
  let output = mat3x3f(
    1.60475, -0.10208, -0.00327,
    -0.53108, 1.10813, -0.07276,
    -0.07367, -0.00605, 1.07602);
  let v = input * c;
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(output * (a / b), vec3f(0.0), vec3f(1.0));
}

@fragment
fn sky_tonemap(in: sky_Vertex) -> @location(0) vec4f {
  let scene = sky_tap(in.uv);
  let bloom = textureSampleLevel(sky_bloom, sky_sampler, in.uv, 0.0).rgb / sky_LEVELS;
  let mapped = sky_aces(mix(scene, bloom, 0.04) * sky_u.exposure);
  let encoded = select(1.055 * pow(mapped, vec3f(1.0 / 2.4)) - 0.055, mapped * 12.92, mapped <= vec3f(0.0031308));
  // Triangular dither of one 8-bit step, applied in the encoded domain.
  let n = fract(52.9829189 * fract(dot(in.position.xy, vec2f(0.06711056, 0.00583715))));
  let m = fract(52.9829189 * fract(dot(in.position.yx + 17.0, vec2f(0.06711056, 0.00583715))));
  let out = clamp(encoded + (n + m - 1.0) / 255.0, vec3f(0.0), vec3f(1.0));
  if (sky_ENCODE) { return vec4f(out, 1.0); }
  // An -srgb target encodes in hardware.
  return vec4f(select(pow((out + 0.055) / 1.055, vec3f(2.4)), out / 12.92, out <= vec3f(0.04045)), 1.0);
}
