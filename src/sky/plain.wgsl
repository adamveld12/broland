// The scene over one colour. Its alpha is the share of the pixel that geometry
// covers, its colour already weighted by it. The clouds, if any, are in front of
// both: rgb their light, a what they let through.
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var clouds: texture_2d<f32>;
@group(0) @binding(2) var linearClamp: sampler;
@group(0) @binding(3) var<uniform> background: vec4f;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs(@builtin(vertex_index) index: u32) -> Vertex {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return Vertex(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
}

@fragment
fn fs(in: Vertex) -> @location(0) vec4f {
  let solid = textureLoad(scene, vec2u(in.position.xy), 0);
  let cloud = textureSampleLevel(clouds, linearClamp, in.uv, 0.0);
  let under = solid.rgb + background.rgb * (1.0 - saturate(solid.a));
  return vec4f(under * cloud.a + cloud.rgb, 1.0);
}
