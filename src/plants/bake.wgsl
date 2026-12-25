// Renders a row of one plant's views into supersampled targets, then averages
// them into the view textures with their mipmaps.

struct View {
  right: vec4f,
  up: vec4f,
  toEye: vec4f,
}

@group(0) @binding(0) var<uniform> views: array<View, view_COUNT>;
// xyz: the plant's centre; w: the radius the views cover.
@group(0) @binding(1) var<uniform> bounds: vec4f;
@group(0) @binding(2) var atlas: texture_2d_array<f32>;
@group(0) @binding(3) var atlasSampler: sampler;

struct Baked {
  @builtin(position) position: vec4f,
  // x: distance along the view ray from the centre plane, 0 near edge, 1 far; y: sky seen.
  @location(0) data: vec2f,
  @location(1) uv: vec2f,
  @location(2) color: vec3f,
  @location(3) @interpolate(flat) tile: u32,
}

@vertex
fn vs(
  @builtin(instance_index) view: u32,
  @location(0) position: vec4f,
  @location(1) uv: vec2f,
  @location(3) color: vec4f,
) -> Baked {
  let v = views[view];
  let p = (position.xyz - bounds.xyz) / bounds.w;
  let depth = 0.5 - 0.5 * dot(p, v.toEye.xyz);
  var out: Baked;
  out.position = vec4f(dot(p, v.right.xyz), dot(p, v.up.xyz), depth, 1.0);
  out.data = vec2f(depth, position.w);
  out.uv = uv;
  out.color = color.rgb * color.rgb * 2.0;
  out.tile = u32(color.a * 255.0 + 0.5) & 127u;
  return out;
}

struct Near {
  @location(0) data: vec4f,
  // Albedo as its square root.
  @location(1) color: vec4f,
}

@fragment
fn fs_near(in: Baked) -> Near {
  let texel = textureSample(atlas, atlasSampler, in.uv, in.tile);
  if (texel.a < 0.5) { discard; }
  return Near(vec4f(in.data, 0.0, 1.0), vec4f(sqrt(texel.rgb * in.color), 1.0));
}

@fragment
fn fs_far(in: Baked) -> @location(0) vec4f {
  if (textureSample(atlas, atlasSampler, in.uv, in.tile).a < 0.5) { discard; }
  return vec4f(in.data.x, 0.0, 0.0, 1.0);
}

@group(1) @binding(0) var nearData: texture_2d<f32>;
@group(1) @binding(1) var farData: texture_2d<f32>;
@group(1) @binding(2) var nearColor: texture_2d<f32>;
@group(1) @binding(3) var target_: texture_storage_2d_array<rgba8unorm, write>;
// Where this row starts in the layer, texels.
@group(1) @binding(4) var<uniform> row: u32;
// Samples per texel and side.
override SAMPLES: u32 = 2u;

// r: nearest depth, g: farthest, b: sky seen, all times a: opacity.
@compute @workgroup_size(8, 8)
fn resolve_depth(@builtin(global_invocation_id) id: vec3u) {
  var sum = vec4f(0.0);
  for (var i = 0u; i < SAMPLES * SAMPLES; i++) {
    let at = id.xy * SAMPLES + vec2u(i % SAMPLES, i / SAMPLES);
    let near = textureLoad(nearData, at, 0);
    sum += vec4f(near.r, textureLoad(farData, at, 0).r, near.g, 1.0) * near.a;
  }
  textureStore(target_, id.xy + vec2u(0u, row), 0, sum / f32(SAMPLES * SAMPLES));
}

// Colour times opacity, and opacity.
@compute @workgroup_size(8, 8)
fn resolve_color(@builtin(global_invocation_id) id: vec3u) {
  var sum = vec4f(0.0);
  for (var i = 0u; i < SAMPLES * SAMPLES; i++) {
    let c = textureLoad(nearColor, id.xy * SAMPLES + vec2u(i % SAMPLES, i / SAMPLES), 0);
    sum += vec4f(c.rgb * c.a, c.a);
  }
  textureStore(target_, id.xy + vec2u(0u, row), 0, sum / f32(SAMPLES * SAMPLES));
}

@group(2) @binding(0) var above: texture_2d_array<f32>;
@group(2) @binding(1) var below: texture_storage_2d_array<rgba8unorm, write>;

@compute @workgroup_size(8, 8)
fn mip(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(below))) { return; }
  let at = id.xy * 2u;
  let sum = textureLoad(above, at, 0, 0) + textureLoad(above, at + vec2u(1u, 0u), 0, 0)
    + textureLoad(above, at + vec2u(0u, 1u), 0, 0) + textureLoad(above, at + vec2u(1u, 1u), 0, 0);
  textureStore(below, id.xy, 0, sum * 0.25);
}
