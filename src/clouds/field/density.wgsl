// Cloud density. "Wind coordinates" are planet-centred surface coordinates turned
// back by the winds' mean drift, so the weather map is at rest in them. The noise
// in them moves on with the local wind, see drift.ts.

// One cycle of the noise's motion.
struct cloud_Phase {
  jump: vec3f,          // its place in the noise, metres
  age: f32,             // drift seconds from its middle
  weight: f32,          // linear in the cross-fade, 0 when not under way
}

struct cloud_Params {
  camQ: vec3f,          // camera in wind coordinates
  orbit: f32,           // 0 below 20 km of altitude, 1 from orbit
  spin: mat3x3f,        // surface axes to wind coordinates
  matA: mat3x3f,        // camera offset to each noise volume's tile coordinates
  matB: mat3x3f,
  matD: mat3x3f,
  anchorA: vec3f,       // camera's tile coordinates, reduced in 64-bit
  stable: f32,          // 0 normal, 1 fully stable air
  anchorB: vec3f,
  anchorD: vec3f,
  phases: array<cloud_Phase, 4>,  // two for the near clouds, two for those seen from orbit
}

@group(3) @binding(0) var<uniform> cloud_params: cloud_Params;
@group(3) @binding(1) var cloud_weather: texture_cube<f32>;
@group(3) @binding(2) var cloud_shape: texture_3d<f32>;
@group(3) @binding(3) var cloud_detail: texture_3d<f32>;
@group(3) @binding(4) var cloud_sampler: sampler;
@group(3) @binding(5) var cloud_drift: texture_cube_array<f32>;

// Sizes of a weather texel and of the finest texel of each noise sample, metres.
const cloud_WEATHER_TEXEL = 19500.0;
const cloud_TEXEL_A = ${TEXEL_A};
const cloud_TEXEL_B = ${TEXEL_B};
const cloud_TEXEL_D = ${TEXEL_D};
const cloud_FLOOR = 1300.0;
const cloud_CIRRUS = 7500.0;
const cloud_CEILING = 8800.0;
// Metres above its base where a cloud has its full extinction.
const cloud_FULL = 300.0;
// Mean and, per mip level, variance of the two noise volumes.
const cloud_SHAPE_MEAN = ${SHAPE_MEAN};
const cloud_DETAIL_MEAN = ${DETAIL_MEAN};
const cloud_SHAPE_VAR = array<f32, 8>(${SHAPE_VAR});
const cloud_DETAIL_VAR = array<f32, 6>(${DETAIL_VAR});
const cloud_WEIGHT = vec3f(0.68, 0.32, 0.22);

// The weather map's alpha holds the height of the local cloud base, at level 0 only.
fn cloud_base(stored: f32) -> f32 {
  return 1200.0 + 4800.0 * stored;
}

// Heaps and sheets rise with the base they stand on. Stable air presses them
// into a low layer, thick enough for a few march steps to fall inside.
fn cloud_top(kind: f32, base: f32) -> f32 {
  let heap = mix(2100.0, 3300.0, smoothstep(0.1, 0.5, kind)) + (base - cloud_FLOOR);
  return mix(mix(heap, 8200.0, smoothstep(0.6, 0.95, kind)), base + 600.0, cloud_params.stable);
}

// E[max(x + noise, 0)] for Gaussian noise of deviation s.
fn cloud_soft(x: f32, s: f32) -> f32 {
  let z = x / s;
  if (z > 4.0) { return x; }
  if (z < -4.0) { return 0.0; }
  let cdf = 0.5 + 0.5 * sign(z) * sqrt(1.0 - exp(-0.6366 * z * z));
  return s * (z * cdf + 0.39894 * exp(-0.5 * z * z));
}

fn cloud_variance_a(lod: f32) -> f32 {
  let i = min(u32(lod), 6u);
  return mix(cloud_SHAPE_VAR[i], cloud_SHAPE_VAR[i + 1u], lod - f32(i));
}

fn cloud_variance_d(lod: f32) -> f32 {
  let i = min(u32(lod), 4u);
  return mix(cloud_DETAIL_VAR[i], cloud_DETAIL_VAR[i + 1u], lod - f32(i));
}

// Where phase `i` reads the noise for wind coordinates `q`, less `q` itself.
fn cloud_moved(i: u32, layer: u32, q: vec3f) -> vec3f {
  let drift = textureSampleLevel(cloud_drift, cloud_sampler, q, layer, 0.0).xyz;
  return cloud_params.phases[i].jump - drift * cloud_params.phases[i].age;
}

// Extinction of the convective and sheet clouds. `coverage` is the fraction of this height that is cloud.
// During a cross-fade the noise of both cycles is mixed, keeping its spread, before the threshold.
fn cloud_low(offset: vec3f, q: vec3f, coverage: f32, footprint: f32) -> f32 {
  let w = cloud_WEIGHT;
  let full = (w.x * w.x + w.y * w.y) * cloud_SHAPE_VAR[0] + w.z * w.z * cloud_DETAIL_VAR[0];
  let spread = sqrt(full);
  let middle = (w.x + w.y) * cloud_SHAPE_MEAN;
  let threshold = middle + spread * (0.5 - coverage) * 3.4;
  let ramp = 0.3 * spread;

  let lodA = clamp(log2(footprint / cloud_TEXEL_A), 0.0, 7.0);
  let lodB = clamp(log2(footprint / cloud_TEXEL_B), 0.0, 7.0);
  let lodD = clamp(log2(footprint / cloud_TEXEL_D), 0.0, 5.0);
  let p = cloud_params;
  let weights = vec2f(p.phases[0].weight, p.phases[1].weight);
  let norm = 1.0 / length(weights);
  var moved: array<vec3f, 2>;
  var n = 0.0;
  for (var k = 0u; k < 2u; k++) {
    if (weights[k] <= 0.0) { continue; }
    moved[k] = offset + cloud_moved(k, 2u * k, q) * p.spin;
    let meso = textureSampleLevel(cloud_shape, cloud_sampler, p.anchorB + p.matB * moved[k], lodB).r;
    // The mesoscale sample also displaces the cells, which hides the repeat of their volume.
    let warp = (meso - cloud_SHAPE_MEAN) * vec3f(0.7, -0.55, 0.45);
    n += weights[k] * (w.x * textureSampleLevel(cloud_shape, cloud_sampler, p.anchorA + p.matA * moved[k] + warp, lodA).r
      + w.y * meso - middle);
  }
  n = middle + n * norm;
  // Variance that filtering has removed from the samples.
  let lost = w.x * w.x * (cloud_SHAPE_VAR[0] - cloud_variance_a(lodA))
           + w.y * w.y * (cloud_SHAPE_VAR[0] - cloud_variance_a(lodB))
           + w.z * w.z * (cloud_DETAIL_VAR[0] - cloud_variance_d(lodD));
  // Fitted: the noise is not quite Gaussian, and this keeps the average density level across footprints.
  let s = sqrt(max(lost, 1e-7)) * (1.32 - (0.42 - 0.15 * coverage) * lost / full - 0.1 * (lost / full) * (1.0 - lost / full));
  // Too far below the threshold for detail to matter.
  if (n + w.z * (1.0 - cloud_DETAIL_MEAN) - threshold < -3.0 * s) { return 0.0; }
  var detail = 0.0;
  if (lodD < 5.0) {
    for (var k = 0u; k < 2u; k++) {
      if (weights[k] <= 0.0) { continue; }
      let sample = textureSampleLevel(cloud_detail, cloud_sampler, p.anchorD + p.matD * moved[k], lodD).r;
      detail += weights[k] * norm * (sample - cloud_DETAIL_MEAN);
    }
  }
  let x = n + w.z * detail - threshold;
  return clamp((cloud_soft(x, s) - cloud_soft(x - ramp, s)) / ramp, 0.0, 1.0);
}

// One sample of the shape volume repeating every `period` metres, about its mean.
fn cloud_wave(p: vec3f, period: f32, footprint: f32) -> f32 {
  let lod = clamp(log2(footprint * 128.0 / period), 0.0, 7.0);
  return (textureSampleLevel(cloud_shape, cloud_sampler, p / period, lod).r - cloud_SHAPE_MEAN) / 0.183;
}

// Clouds as seen from orbit. The near field's noise repeats every few tens of
// kilometres, which prints a weave from there, and its mean density over a
// large footprint is an opaque sheet. This one varies over 20 to 900 km, and
// sets the column's opacity directly, so that thin cloud stays translucent.
fn cloud_orbit(q: vec3f, altitude: f32, footprint: f32) -> f32 {
  // Stretched along the parallels, and each scale displaces the next, which
  // draws streaks and hides the repeats.
  let weights = vec2f(cloud_params.phases[2].weight, cloud_params.phases[3].weight);
  let norm = 1.0 / length(weights);
  var places: array<vec3f, 2>;
  var waves = vec3f(0.0);
  for (var k = 0u; k < 2u; k++) {
    if (weights[k] <= 0.0) { continue; }
    let p = (q + cloud_moved(2u + k, 4u + k, q)) * vec3f(1.0, 1.0, 1.9);
    places[k] = p;
    let a = cloud_wave(p, 1.9e6, footprint);
    let b = cloud_wave(p.zxy + a * 6.0e4, 5.3e5, footprint);
    waves += weights[k] * norm * vec3f(a, b, cloud_wave(p.yzx + b * 3.0e4, 1.45e5, footprint));
  }
  let a = waves.x;
  let b = waves.y;
  let c = waves.z;
  // Displaced, so that the weather map's smooth outlines turn ragged.
  let weather = textureSampleLevel(cloud_weather, cloud_sampler, q + vec3f(b, c, a - b) * 2.2e4,
    max(log2(footprint / cloud_WEATHER_TEXEL), 0.0));
  var extinction = 0.0;

  let amount = weather.r + 0.1 * a + 0.13 * b + 0.12 * c;
  // Fraction of the light the column sends back, which is what brightness shows.
  let white = smoothstep(0.05, 0.85, amount) * clamp(0.86 + 0.18 * b + 0.22 * c, 0.2, 1.0)
    * smoothstep(0.0, 0.06, weather.r);
  // Thick cores stand high enough to cover all but the tallest mountains.
  let top = cloud_FLOOR + 900.0 + 6200.0 * white;
  if (altitude < top) {
    extinction = -log(1.0 - min(white, 0.97)) / (top - cloud_FLOOR);
  }

  if (altitude > cloud_CIRRUS && weather.b > 0.004) {
    let h = (altitude - cloud_CIRRUS) / (cloud_CEILING - cloud_CIRRUS);
    var wave = 0.0;
    for (var k = 0u; k < 2u; k++) {
      if (weights[k] <= 0.0) { continue; }
      wave += weights[k] * norm * cloud_wave(places[k] * vec3f(1.0, 1.0, 3.0) + b * 9.0e4, 7.0e5, footprint);
    }
    let streak = max(1.0 + 0.45 * wave + 0.3 * c, 0.0);
    extinction += weather.b * 4.0 * h * (1.0 - h) * 0.0005 * streak * streak;
  }
  return extinction;
}

fn cloud_density(offset: vec3f, altitude: f32, footprint: f32) -> f32 {
  if (altitude <= cloud_base(0.0) || altitude >= cloud_CEILING) { return 0.0; }
  let q = cloud_params.camQ + cloud_params.spin * offset;
  let orbit = cloud_params.orbit;
  if (orbit >= 1.0) { return cloud_orbit(q, altitude, footprint); }
  let weather = textureSampleLevel(cloud_weather, cloud_sampler, q, max(log2(footprint / cloud_WEATHER_TEXEL), 0.0));
  var extinction = 0.0;

  let kind = weather.g;
  // Near samples read level 0; farther ones, where alpha is something else, the usual base.
  let base = select(cloud_FLOOR, cloud_base(weather.a), footprint <= cloud_WEATHER_TEXEL);
  let y = (altitude - base) / (cloud_top(kind, base) - base);
  if (y > 0.0 && y < 1.0 && weather.r > 0.004) {
    // Flat bases; tops round off because fewer places reach higher.
    let shape = 1.0 - smoothstep(mix(0.6, 0.2, smoothstep(0.1, 0.45, kind)), 1.0, y);
    let coverage = weather.r * shape;
    if (coverage > 0.004) {
      let thickness = mix(0.043, 0.046, smoothstep(0.1, 0.5, kind));
      // A cloud's water grows with height above its base; with a steady number
      // of drops its extinction grows as that height to the power 2/3.
      let filled = pow(min((altitude - base) / cloud_FULL, 1.0), 2.0 / 3.0);
      extinction = cloud_low(offset, q, coverage, footprint) * thickness * filled * smoothstep(0.0, 0.1, coverage);
    }
  }

  if (altitude > cloud_CIRRUS && weather.b > 0.004) {
    let h = (altitude - cloud_CIRRUS) / (cloud_CEILING - cloud_CIRRUS);
    let lod = clamp(log2(footprint / cloud_TEXEL_B), 0.0, 7.0);
    // Linear in the noise, so filtering keeps the average.
    let weights = vec2f(cloud_params.phases[0].weight, cloud_params.phases[1].weight);
    var streak = 0.0;
    for (var k = 0u; k < 2u; k++) {
      if (weights[k] <= 0.0) { continue; }
      let moved = offset + cloud_moved(k, 2u * k + 1u, q) * cloud_params.spin;
      streak += weights[k] * (textureSampleLevel(cloud_shape, cloud_sampler, cloud_params.anchorB + cloud_params.matB * moved, lod).r
        - cloud_SHAPE_MEAN);
    }
    streak = cloud_SHAPE_MEAN + streak / length(weights);
    extinction += weather.b * 4.0 * h * (1.0 - h) * 0.0005 * streak * streak / (cloud_SHAPE_MEAN * cloud_SHAPE_MEAN + cloud_variance_a(lod));
  }
  if (orbit > 0.0) { return mix(extinction, cloud_orbit(q, altitude, footprint), orbit); }
  return extinction;
}

fn cloud_bound(offset: vec3f, altitude: f32, footprint: f32) -> f32 {
  // The footprint reaches as far up and down as it does sideways.
  let lowest = altitude - 0.5 * footprint;
  let highest = altitude + 0.5 * footprint;
  if (highest <= cloud_base(0.0) || lowest >= cloud_CEILING) { return 0.0; }
  let q = cloud_params.camQ + cloud_params.spin * offset;
  // Level 1 upwards hold the maximum coverage in alpha.
  // From orbit the weather lookup is displaced by up to about 60 km.
  let orbit = cloud_params.orbit;
  let reach = max(footprint, 1.2e5 * step(1e-4, orbit));
  let lod = max(log2(reach / cloud_WEATHER_TEXEL), 0.0) + 1.0;
  let weather = textureSampleLevel(cloud_weather, cloud_sampler, q, lod);
  var bound = 0.0;
  // Under the highest base a heap can stand on.
  let top = select(cloud_top(min(weather.g + 0.2, 1.0), cloud_base(1.0)), cloud_CEILING, orbit > 0.0);
  if (weather.a > 0.004 && lowest < top) { bound = 0.046; }
  if (highest > cloud_CIRRUS && weather.b > 0.002) { bound += 0.002; }
  return bound;
}
