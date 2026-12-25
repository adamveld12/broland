// A tile's painted samples, taken on the CPU for every vertex of the grid, so
// that both read the same ones. Nine words per level of detail; see paint-grid.ts.

@group(0) @binding(7) var<storage, read> paint_words: array<u32>;

const paint_WORDS = 9u;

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
  }
  return paint;
}
