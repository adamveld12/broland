// Min and max height of freshly produced tiles, for culling.
@group(0) @binding(0) var heightTex: texture_2d_array<f32>;
@group(0) @binding(1) var<storage, read> slots: array<u32>;
@group(0) @binding(2) var<storage, read_write> bounds: array<vec2f>;

@compute @workgroup_size(1)
fn main(@builtin(global_invocation_id) id: vec3u) {
  var lo = 1e9;
  var hi = -1e9;
  for (var y = 2; y <= ${QUADS} + 2; y++) {
    for (var x = 2; x <= ${QUADS} + 2; x++) {
      let h = textureLoad(heightTex, vec2i(x, y), slots[id.x], 0).rg;
      lo = min(lo, min(h.r, h.g));
      hi = max(hi, max(h.r, h.g));
    }
  }
  bounds[id.x] = vec2f(lo, hi);
}
