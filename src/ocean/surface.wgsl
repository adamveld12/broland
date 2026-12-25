// `ocean_N` is prepended by the Ocean class. Contract: see OceanSurface in contracts.ts.
// The filtering of slopes into variance follows Bruneton, Neyret and Holzschuch 2010.

struct ocean_Params {
  // xyz: pattern x axis in surface axes, w: 0 when no wave is resolved
  e1: vec4f,
  // xyz: pattern z axis, w: wave time
  e2: vec4f,
  // xy: pattern coordinate under the camera in patches, z: patch side, w: mean square slope
  cascade: array<vec4f, 4>,
  // x: slope variance of unrepresented ripples, y: height bound, z: foam decay this frame
  more: vec4f,
}

@group(3) @binding(0) var<uniform> ocean_params: ocean_Params;
// xyz: displacement along pattern x, up, pattern z
@group(3) @binding(1) var ocean_displacement: texture_2d_array<f32>;
// xy: slope, z: squared slope, w: foam
@group(3) @binding(2) var ocean_slopes: texture_2d_array<f32>;
@group(3) @binding(3) var ocean_sampler: sampler;

const ocean_TAU = 6.283185307;
// Inverse of the mean of ocean_lace.
const ocean_LACE_GAIN = 2.2;
// Typical wavelength of each cascade, for shallow water.
const ocean_WAVELENGTH = array<f32, 4>(60.0, 8.0, 1.0, 0.15);

struct ocean_Basis {
  x: vec3f,
  z: vec3f,
}

fn ocean_basis(vertical: vec3f) -> ocean_Basis {
  let a = ocean_params.e1.xyz - vertical * dot(ocean_params.e1.xyz, vertical);
  let x = a * inverseSqrt(max(dot(a, a), 1e-6));
  return ocean_Basis(x, cross(vertical, x));
}

fn ocean_uv(offset: vec3f, cascade: i32) -> vec2f {
  let c = ocean_params.cascade[cascade];
  let p = vec2f(dot(offset, ocean_params.e1.xyz), dot(offset, ocean_params.e2.xyz));
  return c.xy + p / c.z + 0.5 / f32(ocean_N);
}

// Wave height kept at this depth: nothing at the shoreline, and the full swell only in deep water,
// since shallow bays are sheltered from it.
fn ocean_shallow(cascade: i32, depth: f32) -> f32 {
  let open = smoothstep(1.0, 45.0, depth);
  var shelter = 1.0;
  if (cascade == 0) { shelter = mix(0.2, 1.0, open); }
  if (cascade == 1) { shelter = mix(0.55, 1.0, open); }
  // Metal's tanh gives NaN for large arguments, and deep water is thousands of wavelengths.
  return shelter * tanh(clamp(ocean_TAU * depth / ocean_WAVELENGTH[cascade], 0.0, 10.0));
}

fn ocean_hash(cell: vec2i) -> f32 {
  let n = bitcast<vec2u>(cell) * vec2u(0x8da6b343u, 0xd8163841u);
  var h = (n.x ^ n.y) * 0x2c1b3c6du;
  h ^= h >> 15u;
  h *= 0x297a2d39u;
  return f32(h >> 8u) / 16777216.0;
}

// Value noise that repeats every `period` cells, so that it wraps with its patch.
fn ocean_noise(p: vec2f, period: vec2i) -> f32 {
  let low = floor(p);
  let t = p - low;
  let u = t * t * (3.0 - 2.0 * t);
  let a = ((vec2i(low) % period) + period) % period;
  let b = (a + 1) % period;
  return mix(mix(ocean_hash(a), ocean_hash(vec2i(b.x, a.y)), u.x), mix(ocean_hash(vec2i(a.x, b.y)), ocean_hash(b), u.x), u.y);
}

// Torn lace in [0, 1], longer across the wind than along it. `uv` is in patches of the whitecap
// cascade; the integer axes (3, 2) lie along the wind and keep the noise periodic.
fn ocean_lace(uv: vec2f) -> f32 {
  let w = fract(uv);
  let q = vec2f(3.0 * w.x + 2.0 * w.y, 3.0 * w.y - 2.0 * w.x);
  let broad = ocean_noise(q * vec2f(64.0, 24.0), vec2i(64, 24));
  let fine = ocean_noise(q * vec2f(192.0, 96.0) + 2.0 * broad, vec2i(192, 96));
  let ridge = 1.0 - abs(2.0 * fine - 1.0);
  return smoothstep(0.45, 1.05, 0.55 * ridge + 0.65 * broad);
}

fn ocean_displace(offset: vec3f, vertical: vec3f, distance: f32, depth: f32) -> vec3f {
  let spacing = max(0.75, distance * 0.01);
  // Only the two long cascades are wider than two vertex spacings anywhere.
  let fade = vec2f(1.0 - smoothstep(10.0, 24.0, spacing), 1.0 - smoothstep(1.4, 4.0, spacing)) * ocean_params.e1.w;
  var d = vec3f(0.0);
  for (var c = 0; c < 2; c++) {
    let weight = fade[c] * ocean_shallow(c, depth);
    if (weight > 0.0) {
      let lod = max(log2(spacing * f32(ocean_N) / ocean_params.cascade[c].z), 0.0);
      d += weight * textureSampleLevel(ocean_displacement, ocean_sampler, ocean_uv(offset, c), c, lod).xyz;
    }
  }
  let basis = ocean_basis(vertical);
  let bound = ocean_params.more.y;
  return basis.x * d.x + vertical * clamp(d.y, -bound, bound) + basis.z * d.z;
}

struct ocean_Surface {
  normal: vec3f,
  variance: f32,
  foam: f32,
}

fn ocean_surface(offset: vec3f, vertical: vec3f, footprint: f32, depth: f32) -> ocean_Surface {
  var slope = vec2f(0.0);
  var variance = ocean_params.more.x;
  var whitecaps = 0.0;
  // Slopes of the long waves, where whitecaps gather, and of the two shortest, which tear the wash.
  var gust = 0.0;
  var grain = 0.0;
  let top = log2(f32(ocean_N));
  // The footprint is the long side of the pixel on the water; at grazing angles the side across
  // the view is much narrower.
  let squash = clamp(abs(dot(offset, vertical)) / max(length(offset), 1e-3), 0.25, 1.0);
  let toward = vec2f(dot(offset, ocean_params.e1.xyz), dot(offset, ocean_params.e2.xyz));
  let along = toward * inverseSqrt(max(dot(toward, toward), 1e-6));
  let major = along * footprint;
  let minor = vec2f(-along.y, along.x) * footprint * squash;
  let mean = footprint * sqrt(squash);
  for (var c = 0; c < 4; c++) {
    let cascade = ocean_params.cascade[c];
    let shallow = ocean_shallow(c, depth);
    // Before a patch shrinks to a few dozen pixels its repeats would show: keep only its variance.
    let weight = (1.0 - smoothstep(cascade.z / 160.0, cascade.z / 50.0, mean)) * ocean_params.e1.w;
    var unresolved = cascade.w;
    let lod = max(log2(footprint * squash * f32(ocean_N) / cascade.z), 0.0);
    let widen = exp2(max(top - lod, 0.0) * (1.0 - weight)) / cascade.z;
    let uv = ocean_uv(offset, c);
    let texel = textureSampleGrad(ocean_slopes, ocean_sampler, uv, c, major * widen, minor * widen);
    if (weight > 0.0) {
      slope += weight * shallow * texel.xy;
      unresolved = mix(cascade.w, max(texel.z - dot(texel.xy, texel.xy), 0.0), weight * weight);
      if (c == 0) { gust = weight * texel.x; }
      if (c >= 2) { grain += weight * texel.x; }
    }
    // Only the middle waves are the size of whitecaps.
    if (c == 1) {
      // Spots blur with the mips and then thin into the patch's mean, over a wide range.
      let far = smoothstep(0.35, 2.4, mean);
      let cover = textureSampleGrad(ocean_slopes, ocean_sampler, uv, c, major / cascade.z, minor / cascade.z).w;
      let meanCover = textureSampleLevel(ocean_slopes, ocean_sampler, uv, c, top).w;
      // Close up the smooth cover is torn into lace of the same mean.
      let torn = 1.0 - smoothstep(0.15, 0.9, mean);
      var lace = 1.0;
      if (torn > 0.0 && cover > 0.0) { lace = mix(1.0, ocean_lace(uv) * ocean_LACE_GAIN, torn); }
      whitecaps = mix(cover * lace, meanCover, far);
    }
    variance += shallow * shallow * unresolved;
  }
  var foam = whitecaps * clamp(1.0 + 7.0 * gust, 0.3, 1.7) * mix(0.1, 1.0, smoothstep(3.0, 45.0, depth));

  if (depth < 1.2) {
    // The wash runs up and draws back, out of step along the shore.
    let uv = ocean_uv(offset, 1);
    let phase = ocean_TAU * (fract(ocean_params.e2.w * 0.17) + ocean_noise(fract(uv) * 12.0, vec2i(12)));
    let reach = 0.45 + 0.3 * sin(phase);
    let detail = 1.0 - smoothstep(0.2, 1.2, mean);
    let torn = mix(0.55, ocean_lace(uv * 3.0) * 1.8 + 3.0 * grain, detail);
    let front = smoothstep(reach - 0.25, reach, depth) * (1.0 - smoothstep(reach, reach + 0.12, depth));
    let behind = 0.3 * (1.0 - smoothstep(0.0, reach, depth));
    foam += max(front + behind, 0.0) * max(torn, 0.0);
  }

  let basis = ocean_basis(vertical);
  let normal = normalize(vertical - basis.x * slope.x - basis.z * slope.y);
  return ocean_Surface(normal, variance, clamp(foam, 0.0, 1.0));
}
