// One-time generation of the tiling noise volumes.

// --- Noise volumes: r8 texels packed four to a word, rows padded to 256 bytes. ---

struct Volume { size: u32, detail: u32 }
@group(0) @binding(0) var<uniform> volume: Volume;
@group(0) @binding(1) var<storage, read_write> texels: array<u32>;
@group(0) @binding(2) var<storage, read> finer: array<u32>;

fn row_words(size: u32) -> u32 {
  return max((size / 4u + 63u) / 64u, 1u) * 64u;
}

fn value_at(p: vec3f) -> f32 {
  if (volume.detail == 1u) {
    return clamp(billows(p, 3) * 1.3 - 0.15, 0.0, 1.0);
  }
  let shape = 0.5 + 0.5 * (perlin(p * 4.0, 4) + 0.5 * perlin(p * 8.0, 8) + 0.25 * perlin(p * 16.0, 16));
  let cells = billows(p, 4);
  // Perlin-Worley: connected like Perlin, with Worley's round edges.
  let value = cells + clamp(shape, 0.0, 1.0) * (1.0 - cells);
  return clamp((value - 0.35) * 1.7, 0.0, 1.0);
}

@compute @workgroup_size(4, 4, 4)
fn fill(@builtin(global_invocation_id) id: vec3u) {
  let size = volume.size;
  if (id.x * 4u >= size || id.y >= size || id.z >= size) { return; }
  var word = 0u;
  for (var i = 0u; i < 4u; i++) {
    let p = (vec3f(f32(id.x * 4u + i), f32(id.y), f32(id.z)) + 0.5) / f32(size);
    word |= u32(value_at(p) * 255.0 + 0.5) << (8u * i);
  }
  texels[(id.z * size + id.y) * row_words(size) + id.x] = word;
}

// `volume.size` is the coarser level's size; widths below 4 still fill one word.
@compute @workgroup_size(4, 4, 4)
fn shrink(@builtin(global_invocation_id) id: vec3u) {
  let size = volume.size;
  if (id.x * 4u >= size || id.y >= size || id.z >= size) { return; }
  let fine = size * 2u;
  var word = 0u;
  for (var i = 0u; i < min(size, 4u); i++) {
    let base = vec3u(id.x * 4u + i, id.y, id.z) * 2u;
    var sum = 0u;
    for (var c = 0u; c < 8u; c++) {
      let p = base + vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
      sum += (finer[(p.z * fine + p.y) * row_words(fine) + p.x / 4u] >> (8u * (p.x % 4u))) & 255u;
    }
    word |= ((sum + 4u) / 8u) << (8u * i);
  }
  texels[(id.z * size + id.y) * row_words(size) + id.x] = word;
}
