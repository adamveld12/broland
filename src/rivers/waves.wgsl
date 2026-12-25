// Tileable reference textures for the wave sprites: slopes from a sum of waves
// with whole wave numbers, after Tessendorf 2004. Each mip level leaves out the
// waves it cannot hold.

struct Wave {
  // wave number (cycles per tile), slope amplitude, phase
  k: vec2f,
  amplitude: f32,
  phase: f32,
  // radians per second
  omega: f32,
  pad0: f32,
  pad1: f32,
  pad2: f32,
}

@group(0) @binding(0) var<storage, read> waves: array<Wave>;
@group(0) @binding(1) var<uniform> time: vec4f;
@group(1) @binding(0) var target_level: texture_storage_2d_array<rgba16float, write>;

override LAYER: u32 = 0;
const WAVES = 32u;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(target_level);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  var slope = vec2f(0.0);
  for (var i = 0u; i < WAVES; i++) {
    let w = waves[LAYER * WAVES + i];
    let n = length(w.k);
    let keep = clamp(2.0 - 4.0 * n / f32(size.x), 0.0, 1.0);
    let phase = fract(dot(w.k, uv) + w.phase) * 6.283185307 - w.omega * time.x;
    slope += w.k / n * (w.amplitude * keep * cos(phase));
  }
  textureStore(target_level, id.xy, LAYER, vec4f(slope, 0.0, 1.0));
}
