// Cloud density. "Wind coordinates" are planet-centred surface coordinates turned
// back by the wind's drift, so the pattern is at rest in them.

struct cloud_Params {
  camQ: vec3f,          // camera in wind coordinates
  spin: mat3x3f,        // surface axes to wind coordinates
  matA: mat3x3f,        // camera offset to each noise volume's tile coordinates
  matB: mat3x3f,
  matD: mat3x3f,
  anchorA: vec3f,       // camera's tile coordinates, reduced in 64-bit
  anchorB: vec3f,
  anchorD: vec3f,
}

@group(3) @binding(0) var<uniform> cloud_params: cloud_Params;
@group(3) @binding(1) var cloud_weather: texture_cube<f32>;
@group(3) @binding(2) var cloud_shape: texture_3d<f32>;
@group(3) @binding(3) var cloud_detail: texture_3d<f32>;
@group(3) @binding(4) var cloud_sampler: sampler;

// Sizes of a weather texel and of the finest texel of each noise sample, metres.
const cloud_WEATHER_TEXEL = 19500.0;
const cloud_TEXEL_A = ${TEXEL_A};
const cloud_TEXEL_B = ${TEXEL_B};
const cloud_TEXEL_D = ${TEXEL_D};
const cloud_FLOOR = 1300.0;
const cloud_CIRRUS = 7500.0;
const cloud_CEILING = 8800.0;
// Mean and, per mip level, variance of the two noise volumes.
const cloud_SHAPE_MEAN = ${SHAPE_MEAN};
const cloud_DETAIL_MEAN = ${DETAIL_MEAN};
const cloud_SHAPE_VAR = array<f32, 8>(${SHAPE_VAR});
const cloud_DETAIL_VAR = array<f32, 6>(${DETAIL_VAR});
const cloud_WEIGHT = vec3f(0.68, 0.32, 0.22);

fn cloud_top(kind: f32) -> f32 {
  let heap = mix(2100.0, 3300.0, smoothstep(0.1, 0.5, kind));
  return mix(heap, 8200.0, smoothstep(0.6, 0.95, kind));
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

// Extinction of the convective and sheet clouds. `coverage` is the fraction of this height that is cloud.
fn cloud_low(offset: vec3f, coverage: f32, footprint: f32) -> f32 {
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
  let meso = textureSampleLevel(cloud_shape, cloud_sampler, p.anchorB + p.matB * offset, lodB).r;
  // The mesoscale sample also displaces the cells, which hides the repeat of their volume.
  let warp = (meso - cloud_SHAPE_MEAN) * vec3f(0.7, -0.55, 0.45);
  var n = w.x * textureSampleLevel(cloud_shape, cloud_sampler, p.anchorA + p.matA * offset + warp, lodA).r + w.y * meso;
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
    detail = textureSampleLevel(cloud_detail, cloud_sampler, p.anchorD + p.matD * offset, lodD).r - cloud_DETAIL_MEAN;
  }
  let x = n + w.z * detail - threshold;
  return clamp((cloud_soft(x, s) - cloud_soft(x - ramp, s)) / ramp, 0.0, 1.0);
}

fn cloud_density(offset: vec3f, altitude: f32, footprint: f32) -> f32 {
  if (altitude <= cloud_FLOOR || altitude >= cloud_CEILING) { return 0.0; }
  let q = cloud_params.camQ + cloud_params.spin * offset;
  let weather = textureSampleLevel(cloud_weather, cloud_sampler, q, max(log2(footprint / cloud_WEATHER_TEXEL), 0.0));
  var extinction = 0.0;

  let kind = weather.g;
  let y = (altitude - cloud_FLOOR) / (cloud_top(kind) - cloud_FLOOR);
  if (y < 1.0 && weather.r > 0.004) {
    // Flat bases; tops round off because fewer places reach higher.
    let shape = smoothstep(0.0, 0.07, y) * (1.0 - smoothstep(mix(0.6, 0.2, smoothstep(0.1, 0.45, kind)), 1.0, y));
    let coverage = weather.r * shape;
    if (coverage > 0.004) {
      let thickness = mix(0.014, 0.028, smoothstep(0.1, 0.5, kind));
      extinction = cloud_low(offset, coverage, footprint) * thickness * smoothstep(0.0, 0.1, coverage);
    }
  }

  if (altitude > cloud_CIRRUS && weather.b > 0.004) {
    let h = (altitude - cloud_CIRRUS) / (cloud_CEILING - cloud_CIRRUS);
    let lod = clamp(log2(footprint / cloud_TEXEL_B), 0.0, 7.0);
    // Linear in the noise, so filtering keeps the average.
    let streak = textureSampleLevel(cloud_shape, cloud_sampler, (cloud_params.anchorB + cloud_params.matB * offset), lod).r;
    extinction += weather.b * 4.0 * h * (1.0 - h) * 0.0005 * streak * streak / (cloud_SHAPE_MEAN * cloud_SHAPE_MEAN + cloud_variance_a(lod));
  }
  return extinction;
}

fn cloud_bound(offset: vec3f, altitude: f32, footprint: f32) -> f32 {
  // The footprint reaches as far up and down as it does sideways.
  let lowest = altitude - 0.5 * footprint;
  let highest = altitude + 0.5 * footprint;
  if (highest <= cloud_FLOOR || lowest >= cloud_CEILING) { return 0.0; }
  let q = cloud_params.camQ + cloud_params.spin * offset;
  // Level 1 upwards hold the maximum coverage in alpha.
  let lod = max(log2(footprint / cloud_WEATHER_TEXEL), 0.0) + 1.0;
  let weather = textureSampleLevel(cloud_weather, cloud_sampler, q, lod);
  var bound = 0.0;
  if (weather.a > 0.004 && lowest < cloud_top(min(weather.g + 0.2, 1.0))) { bound = 0.028; }
  if (highest > cloud_CIRRUS && weather.b > 0.002) { bound += 0.002; }
  return bound;
}
