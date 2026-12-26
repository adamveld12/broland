// Fills rows of one height window with the producer's height function at the
// window's spacing; appended to terrainCode(). `tile` holds the window's frame.

struct relief_Fill {
  row: u32,
  slot: u32,
  side: u32, // texels a side
}
@group(0) @binding(8) var<uniform> relief_fill: relief_Fill;
// x: height above the sea, or the sea; y: the sky openness, filled by march.wgsl.
@group(0) @binding(9) var<storage, read_write> relief_texels: array<vec2f>;
// Of every texel: the painted offset and calm as floats, then the ten biome
// shares as unorm8; zero where nothing is painted.
@group(0) @binding(10) var<storage, read> relief_paint: array<array<u32, 5>>;

@compute @workgroup_size(8, 8)
fn relief_heights(@builtin(global_invocation_id) id: vec3u) {
  let texel = vec2u(id.x, id.y + relief_fill.row);
  if (any(texel >= vec2u(relief_fill.side))) { return; }
  let at = texel.y * relief_fill.side + texel.x;
  spacings = vec2f(tile.spacing);
  var paint: Paint;
  paint.off = vec2f(bitcast<f32>(relief_paint[at][0]));
  paint.calm = vec2f(bitcast<f32>(relief_paint[at][1]));
  for (var b = 0u; b < 10u; b++) {
    paint.biome[b] = vec2f(unpack4x8unorm(relief_paint[at][2u + b / 4u])[b % 4u]);
  }
  // directionDelta() measures from vertex 32, the middle of a tile.
  let vertex = vec2f(texel) + 0.5 - 0.5 * f32(relief_fill.side) + 32.0;
  let height = terrain(directionDelta(vertex), paint).height;
  relief_texels[relief_fill.slot * relief_fill.side * relief_fill.side + at] = vec2f(max(height, 0.0), 1.0);
}
