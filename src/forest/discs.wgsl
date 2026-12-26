// The share of the ground that crowns cover, seen from above (section 4 of
// Bruneton and Neyret 2012): where texels are fine, one disc per tree, placed as
// src/plants/place.ts places it; further out the average, with the same mean.
// Follows density.wgsl; discs.ts writes the tables and `tile.discs`.
//
// The discs do not know what only the CPU does: each tree's own biome weights
// and alpine shelter, desert washes, ponds, and the gap kept to water and roads.

struct forest_Tile {
  base: vec2i,     // placement candidate at the tile centre
  hash: u32,       // of the seed, the tree layer and the face
  at: vec2f,       // the centre within that candidate
  per_quad: vec2f, // candidates per grid quad
  bend: vec2f,     // and per grid quad squared
  metric: vec3f,   // squared metres per candidate: xx, xy, yy
}

// density.ts's cover is relative to the densest stand, whose crowns take this
// share of the ground.
const forest_GEOMETRIC_SHARE = 0.8;
// Texel sizes in metres over which discs give way to the average.
const forest_DISC_TEXELS = vec2f(9.0, 16.0);
// The search for trees grows with the widest crown, so the few wider are cut.
const forest_MAX_RADIUS = 7.0;

fn forest_unit(h: u32, k: u32) -> f32 {
  return f32(forest_mix(h, k)) / 4294967296.0;
}

fn forest_pick(first: u32, end: u32, u: f32) -> u32 {
  var i = first;
  while (i + 1u < end && u >= forest_upTo[i]) { i++; }
  return i;
}

// `average` is forest_cover's; returns the crown tint and the share of the
// ground under crowns.
fn forest_discs(average: vec4f, vertex: vec2f, dir: vec3f, weights: array<vec2f, 10>, height: f32,
  slope: f32, temperature: f32, painted: vec2f) -> vec4f {
  let mean = average.a * forest_GEOMETRIC_SHARE;
  let texel = spacings.x;
  let fade = 1.0 - smoothstep(forest_DISC_TEXELS.x, forest_DISC_TEXELS.y, texel);
  if (fade <= 0.0 || mean <= 0.005) { return vec4f(average.rgb, mean); }

  let t = tile.discs;
  let q = vertex - 32.0;
  let at = t.at + q * (t.per_quad + q * t.bend);
  // A crown smaller than a texel is spread over a disc of the texel's area,
  // with an edge half a texel wide.
  let least = 0.564 * texel;
  let edge = 0.5 * texel;
  let reach = max(forest_MAX_RADIUS, least) + 0.5 * edge;
  let span = reach / sqrt(t.metric.xz);
  let low = vec2i(floor(at - span - 0.9));
  let high = vec2i(floor(at + span - 0.1));
  let limits = forest_limits(weights, height, slope, temperature);
  var sum = vec4f(0.0);
  for (var i = low.x; i <= high.x; i++) {
    let column = forest_mix(t.hash, bitcast<u32>(t.base.x + i));
    for (var j = low.y; j <= high.y; j++) {
      let h = forest_mix(column, bitcast<u32>(t.base.y + j));
      let d = vec2f(f32(i), f32(j)) + 0.1 + 0.8 * vec2f(forest_unit(h, 1u), forest_unit(h, 2u)) - at;
      let distance2 = t.metric.x * d.x * d.x + 2.0 * t.metric.y * d.x * d.y + t.metric.z * d.y * d.y;
      if (distance2 >= reach * reach) { continue; }

      var left = forest_unit(h, 4u) - weights[0].x;
      var b = 0;
      while (left >= 0.0 && b < 9) {
        b++;
        left -= weights[b].x;
      }
      let density = forest_density[b] * (1.0 - painted.x) + painted.y;
      let accept = forest_unit(h, 3u);
      let first = forest_first[b];
      let end = forest_first[b + 1];
      if (accept >= density || first == end) { continue; }
      let growth = forest_growth[b];
      let any_ = forest_unit(h, 11u);
      var k = forest_pick(first, end, select(any_, forest_here.y, forest_unit(h, 10u) < growth.y));
      if (forest_crown[k].w > 0.0) { k = forest_pick(first, end, any_); }
      let crown = forest_crown[k];
      var chance = density * (1.0 - growth.x * (1.0 - painted.x) * 0.88 * (1.0 - forest_here.x)) * crown.y * limits;
      var scale = 1.0 + (forest_unit(h, 5u) - 0.5) * crown.z;
      if (b == biome_ALPINE) {
        // 0.35: the mean shelter, which needs the heights around the tree.
        chance *= 0.35 * (1.0 - smoothstep(0.3, 0.55, slope)) * smoothstep(-6.0, 3.0, temperature)
          * smoothstep(-2.0, 5.0, temperature);
        scale *= 0.6 + 0.4 * smoothstep(-2.0, 7.0, temperature);
      }
      if (accept >= chance) { continue; }

      // Painted stands close at forest_GEOMETRIC_SHARE of their crowns' room.
      let radius = min(sqrt(crown.x * (1.0 - 0.2 * painted.x) / 3.14159265) * scale, forest_MAX_RADIUS);
      let wide = max(radius, least);
      let share = radius * radius / (wide * wide) * saturate((wide - sqrt(distance2)) / edge + 0.5);
      let species = forest_species[k];
      let tint = species.rgb / species.a * (0.75 + 0.5 * f32(forest_mix(h, 7u) & 255u) / 255.0);
      sum += share * vec4f(tint, 1.0);
    }
  }
  var tint = average.rgb;
  if (sum.a > 0.0) { tint = mix(tint, sum.rgb / sum.a, fade * saturate(4.0 * sum.a)); }
  return vec4f(tint, mix(mean, min(sum.a, 1.0), fade));
}
