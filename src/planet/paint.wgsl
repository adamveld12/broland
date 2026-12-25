// A tile's painted samples, taken on the CPU for every vertex of the height
// grid, so that both read the same ones. Eleven words per level of detail; see
// paint-grid.ts.

@group(0) @binding(7) var<storage, read> paint_words: array<u32>;

const paint_WORDS = 11u;

fn paint_at(vertex: u32) -> Paint {
  var paint: Paint;
  if (tile.painted == 0u) { return paint; }
  for (var k = 0u; k < 2u; k++) {
    let at = (vertex * 2u + k) * paint_WORDS;
    paint.off[k] = bitcast<f32>(paint_words[at]);
    paint.calm[k] = bitcast<f32>(paint_words[at + 1u]);
    let a = unpack2x16snorm(paint_words[at + 2u]);
    paint.temperature[k] = a.x * 100.0;
    paint.moisture[k] = a.y * 2.0;
    let b = unpack2x16snorm(paint_words[at + 3u]);
    paint.trees[k] = b.x;
    paint.treeShare[k] = b.y;
    for (var w = 0u; w < 5u; w++) {
      let c = unpack2x16snorm(paint_words[at + 4u + w]);
      paint.biome[2u * w][k] = c.x;
      paint.biome[2u * w + 1u][k] = c.y;
    }
    paint.riseU[k] = bitcast<f32>(paint_words[at + 9u]);
    paint.riseV[k] = bitcast<f32>(paint_words[at + 10u]);
  }
  return paint;
}

// Catmull-Rom weights of the four samples around a point `t` of the way from the
// second to the third.
fn paint_cubic(t: f32) -> vec4f {
  let t2 = t * t;
  let t3 = t2 * t;
  return 0.5 * vec4f(-t3 + 2.0 * t2 - t, 3.0 * t3 - 5.0 * t2 + 2.0, -3.0 * t3 + 4.0 * t2 + t, t3 - t2);
}

// The vertex's own level between vertices, for the detail grid. Height and calm
// shape the ground, so they are smooth, or its slopes would step at every vertex.
fn paint_between(vertex: vec2f) -> Paint {
  var paint: Paint;
  if (tile.painted == 0u) { return paint; }
  // Vertex (-4, -4) is the first of the grid.
  let low = floor(vertex);
  let f = vertex - low;
  let first = vec2u(low + 4.0);
  for (var c = 0u; c < 4u; c++) {
    let o = vec2u(c & 1u, c >> 1u);
    let weights = select(1.0 - f, f, o == vec2u(1u));
    let weight = weights.x * weights.y;
    let at = paint_at((first.y + o.y) * GRID + first.x + o.x);
    paint.riseU += weight * at.riseU;
    paint.riseV += weight * at.riseV;
    paint.temperature += weight * at.temperature;
    paint.moisture += weight * at.moisture;
    paint.trees += weight * at.trees;
    paint.treeShare += weight * at.treeShare;
    for (var b = 0; b < 10; b++) { paint.biome[b] += weight * at.biome[b]; }
  }
  let wx = paint_cubic(f.x);
  let wy = paint_cubic(f.y);
  var shaped = vec2f(0.0); // off and calm
  for (var j = 0u; j < 4u; j++) {
    for (var i = 0u; i < 4u; i++) {
      let at = ((first.y + j - 1u) * GRID + first.x + i - 1u) * 2u * paint_WORDS;
      shaped += wx[i] * wy[j] * vec2f(bitcast<f32>(paint_words[at]), bitcast<f32>(paint_words[at + 1u]));
    }
  }
  paint.off = vec2f(shaped.x);
  paint.calm = vec2f(saturate(shaped.y));
  return paint;
}
