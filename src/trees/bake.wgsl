// Renders the depth views of one tree into an atlas, then averages the atlas
// into one layer per view with its mipmaps.

struct View {
  right: vec4f,
  up: vec4f,
  toEye: vec4f,
}

@group(0) @binding(0) var<uniform> views: array<View, 64>;
// xyz: the tree's centre; w: the radius the views cover.
@group(0) @binding(1) var<uniform> bounds: vec4f;

struct Baked {
  @builtin(position) position: vec4f,
  // x: distance along the view ray from the centre plane, 0 near edge, 1 far; y: sky seen.
  @location(0) data: vec2f,
}

@vertex
fn vs(@location(0) vertex: vec4f, @builtin(instance_index) view: u32) -> Baked {
  let v = views[view];
  let p = (vertex.xyz - bounds.xyz) / bounds.w;
  let depth = 0.5 - 0.5 * dot(p, v.toEye.xyz);
  var out: Baked;
  out.position = vec4f(dot(p, v.right.xyz), dot(p, v.up.xyz), depth, 1.0);
  out.data = vec2f(depth, vertex.w);
  return out;
}

@fragment
fn fs(in: Baked) -> @location(0) vec4f {
  return vec4f(in.data, 0.0, 1.0);
}

@group(0) @binding(2) var nearAtlas: texture_2d<f32>;
@group(0) @binding(3) var farAtlas: texture_2d<f32>;
@group(0) @binding(4) var layers: texture_storage_2d_array<rgba8unorm, write>;
// The first layer this species writes.
@group(0) @binding(5) var<uniform> first: u32;

// r: nearest depth, g: farthest, b: sky seen, all times a: opacity.
@compute @workgroup_size(8, 8, 1)
fn resolve(@builtin(global_invocation_id) id: vec3u) {
  let cell = vec2u(id.z % 8u, id.z / 8u);
  let size = textureDimensions(layers).x;
  let origin = (cell * size + id.xy) * 2u;
  var sum = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) {
    let at = origin + vec2u(i & 1u, i >> 1u);
    let near = textureLoad(nearAtlas, at, 0);
    sum += vec4f(near.r, textureLoad(farAtlas, at, 0).r, near.g, 1.0) * near.a;
  }
  textureStore(layers, id.xy, first + id.z, sum * 0.25);
}

@group(0) @binding(6) var above: texture_2d_array<f32>;

@compute @workgroup_size(8, 8, 1)
fn mip(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(layers))) { return; }
  let at = id.xy * 2u;
  let sum = textureLoad(above, at, id.z, 0) + textureLoad(above, at + vec2u(1u, 0u), id.z, 0)
    + textureLoad(above, at + vec2u(0u, 1u), id.z, 0) + textureLoad(above, at + vec2u(1u, 1u), id.z, 0);
  textureStore(layers, id.xy, id.z, sum * 0.25);
}
