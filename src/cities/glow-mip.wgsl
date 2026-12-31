// The coarser levels of the map that glow-map.wgsl draws, and the map that is read, made of them.
@group(0) @binding(0) var finer: texture_2d<f32>;
@group(0) @binding(1) var linear_: sampler;

@vertex
fn mip_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn mip_fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return textureSampleLevel(finer, linear_, position.xy * 2.0 / vec2f(textureDimensions(finer)), 0.0);
}

// Light from below spreads with a long tail, which wider levels stand for. `finer` has all levels from the one made.
@fragment
fn tail_fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let uv = position.xy / vec2f(textureDimensions(finer));
  return 0.6 * textureSampleLevel(finer, linear_, uv, 0.0) + 0.28 * textureSampleLevel(finer, linear_, uv, 1.4) + 0.12 * textureSampleLevel(finer, linear_, uv, 2.8);
}
