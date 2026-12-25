// Mirrors density.ts. `standWeight` and `groveWeight` are how far the tile
// resolves those patterns; what it cannot resolve is replaced by its mean, so
// that brightness holds as tiles split.

const forest_STAND = 140.0;
const forest_GROVE = 320.0;
// Means of the stand and grove smoothsteps over the sphere.
const forest_STAND_MEAN = 0.813;
const forest_GROVE_MEAN = 0.33;

fn forest_mix(a: u32, b: u32) -> u32 {
  var h = (a ^ (b * 0x9e3779b1u)) * 0x85ebca6bu;
  h ^= h >> 13u;
  h *= 0xc2b2ae35u;
  return h ^ (h >> 16u);
}

fn forest_patch(dir: vec3f, size: f32, seed: u32) -> f32 {
  let p = dir * (6360000.0 / size);
  let low = floor(p);
  let f = p - low;
  let cell = vec3i(low);
  var sum = 0.0;
  for (var c = 0u; c < 8u; c++) {
    let d = vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
    let at = bitcast<vec3u>(cell) + d;
    let w = select(1.0 - f, f, d == vec3u(1u));
    sum += w.x * w.y * w.z * (f32(forest_mix(forest_mix(forest_mix(seed, at.x), at.y), at.z)) / 4294967296.0);
  }
  return sum;
}

// x: trees as a share of the densest forest, y: share of conifers. `spread`
// widens the moisture ramp by the climate detail the tile leaves out.
fn forest_cover(dir: vec3f, height: f32, slope: f32, temperature: f32, moisture: f32,
  spread: f32, standWeight: f32, groveWeight: f32) -> vec2f {
  var share = smoothstep(2.5, 5.0, height) * (1.0 - smoothstep(0.55, 0.95, slope))
    * smoothstep(0.38 - spread, 0.6 + spread, moisture) * smoothstep(-3.0, 4.0, temperature);
  if (share <= 0.0) { return vec2f(0.0, 1.0); }
  var stand = forest_STAND_MEAN;
  if (standWeight > 0.0) {
    stand = mix(stand, smoothstep(0.25, 0.45, forest_patch(dir, forest_STAND, 3u)), standWeight);
  }
  share *= 0.12 + 0.88 * stand;
  var grove = forest_GROVE_MEAN;
  if (groveWeight > 0.0) {
    grove = mix(grove, smoothstep(0.45, 0.7, forest_patch(dir, forest_GROVE, 11u)), groveWeight);
  }
  let warm = smoothstep(4.0, 20.0, temperature);
  return vec2f(share, 1.0 - warm * (0.15 + 0.85 * grove));
}
