// Mirrors density.ts, which generates the tables. `standWeight` and
// `groveWeight` are how far the tile resolves those patterns; what it cannot
// resolve is replaced by its mean, so that brightness holds as tiles split.

// Mean of the stand smoothstep over the sphere.
const forest_STAND_MEAN = 0.813;
// Stored where nothing grows, so that filtering does not darken the edges.
const forest_NO_TINT = vec3f(0.05, 0.09, 0.02);
// Cover of a stand painted at full density.
const forest_CLOSED = 0.8;

fn forest_mix(a: u32, b: u32) -> u32 {
  var h = (a ^ (b * 0x9e3779b1u)) * 0x85ebca6bu;
  h ^= h >> 13u;
  h *= 0xc2b2ae35u;
  return h ^ (h >> 16u);
}

fn forest_stand(dir: vec3f) -> f32 {
  let p = dir * (body_RADIUS / forest_STAND);
  let low = floor(p);
  let f = p - low;
  let cell = vec3i(low);
  var sum = 0.0;
  for (var c = 0u; c < 8u; c++) {
    let d = vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
    let at = bitcast<vec3u>(cell) + d;
    let w = select(1.0 - f, f, d == vec3u(1u));
    sum += w.x * w.y * w.z * (f32(forest_mix(forest_mix(forest_mix(3u, at.x), at.y), at.z)) / 4294967296.0);
  }
  return smoothstep(0.25, 0.45, sum);
}

fn forest_grove(dir: vec3f) -> f32 {
  let p = dir * (body_RADIUS / forest_GROVE);
  let low = floor(p);
  let cell = vec3i(low);
  var best = 1e9;
  var id = 0u;
  for (var c = 0u; c < 8u; c++) {
    let d = vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
    let at = bitcast<vec3u>(cell) + d;
    let h = forest_mix(forest_mix(forest_mix(17u, at.x), at.y), at.z);
    let jitter = vec3f(vec3u(h & 1023u, (h >> 10u) & 1023u, (h >> 20u) & 1023u)) / 1023.0 - 0.5;
    let to = low + vec3f(d) + jitter - p;
    let distance2 = dot(to, to);
    if (distance2 < best) {
      best = distance2;
      id = h;
    }
  }
  return f32(forest_mix(id, 23u) >> 8u) / 16777216.0;
}

// None under water, on beaches, steep rock, frozen ground or open tundra.
fn forest_limits(weights: array<vec2f, 10>, height: f32, slope: f32, temperature: f32) -> f32 {
  let wetland = weights[biome_WETLAND].x;
  return smoothstep(2.5 - 2.3 * wetland, 5.0 - 4.3 * wetland, height)
    * (1.0 - smoothstep(0.55, 0.95, slope)) * smoothstep(-7.0, -2.0, temperature)
    * (1.0 - smoothstep(0.1, 0.6, weights[biome_TUNDRA].x));
}

// The stand and grove of the last forest_cover, which forest_discs goes by.
var<private> forest_here: vec2f;

// rgb: mean crown tint, a: share of the ground the trees cover. `painted` is
// the painted share of the trees' density and that share times the density.
fn forest_cover(dir: vec3f, weights: array<vec2f, 10>, height: f32, slope: f32, temperature: f32,
  standWeight: f32, groveWeight: f32, painted: vec2f) -> vec4f {
  let limits = forest_limits(weights, height, slope, temperature);
  if (limits <= 0.0) { return vec4f(forest_NO_TINT, 0.0); }
  var stand = forest_STAND_MEAN;
  if (standWeight > 0.0) { stand = mix(stand, forest_stand(dir), standWeight); }
  var grove = 0.0;
  if (groveWeight > 0.0) { grove = forest_grove(dir); }
  forest_here = vec2f(stand, grove);
  var sum = vec4f(0.0);
  for (var b = 0; b < 10; b++) {
    let weight = weights[b].x;
    let end = forest_first[b + 1];
    var i = forest_first[b];
    if (weight <= 0.0 || i == end) { continue; }
    let growth = forest_growth[b];
    var here = forest_means[b];
    if (groveWeight > 0.0) {
      while (i + 1u < end && grove >= forest_upTo[i]) { i++; }
      here = mix(here, forest_species[i], growth.y * groveWeight);
    }
    if (b == biome_ALPINE) { here *= smoothstep(-2.0, 5.0, temperature); }
    sum += weight * here * (1.0 - growth.x + growth.x * (0.12 + 0.88 * stand));
  }
  let tint = select(forest_NO_TINT, sum.rgb / sum.a, sum.a > 0.0);
  return vec4f(tint, (min(sum.a, 1.0) * (1.0 - painted.x) + forest_CLOSED * painted.y) * limits);
}
