// `ocean_N` is prepended by the Ocean class. Contract: see OceanSurface in contracts.ts.
// Wave displacement, slopes and slope variance follow ocean.glsl of Bruneton,
// Neyret and Holzschuch 2010 (see LICENSE).

struct ocean_Params {
  // xyz: pattern x axis (the wind) in surface axes, w: 0 when no wave is resolved
  e1: vec4f,
  // xyz: pattern y axis, w: time of the shore wash
  e2: vec4f,
  // xy: pattern coordinate under the camera in grids, z: grid side, w: share of slope variance
  grid: array<vec4f, 4>,
  // x: height bound, y: seconds since the last simulation
  more: vec4f,
  // y: significant wave height, z: longest peak wavelength, w: slope variance over the table's
  sea: vec4f,
}

@group(3) @binding(0) var<uniform> ocean_params: ocean_Params;
// Layers as written by simulate.wgsl.
@group(3) @binding(1) var ocean_waves: texture_2d_array<f32>;
// xy: filtered slope variance along and across the wind
@group(3) @binding(2) var ocean_slopeVariance: texture_3d<f32>;
@group(3) @binding(3) var ocean_repeat: sampler;
@group(3) @binding(4) var ocean_clamp: sampler;

const ocean_TAU = 6.283185307;
// Typical wavelength in each grid, for shallow water; the sea's peak stands in for the first.
const ocean_WAVELENGTH = array<f32, 4>(60.0, 20.0, 1.0, 0.15);

struct ocean_Basis {
  x: vec3f,
  y: vec3f,
}

fn ocean_basis(vertical: vec3f) -> ocean_Basis {
  let a = ocean_params.e1.xyz - vertical * dot(ocean_params.e1.xyz, vertical);
  let x = a * inverseSqrt(max(dot(a, a), 1e-6));
  return ocean_Basis(x, cross(vertical, x));
}

fn ocean_plane(v: vec3f) -> vec2f {
  return vec2f(dot(v, ocean_params.e1.xyz), dot(v, ocean_params.e2.xyz));
}

fn ocean_uv(offset: vec3f, grid: i32) -> vec2f {
  let g = ocean_params.grid[grid];
  return g.xy + ocean_plane(offset) / g.z;
}

// Wave height kept at this depth: nothing at the shoreline, and the longest waves in full only in
// deep water, since shallow bays are sheltered from them.
fn ocean_shallow(grid: i32, depth: f32) -> f32 {
  let open = smoothstep(1.0, 45.0, depth);
  var shelter = 1.0;
  if (grid == 0) { shelter = mix(0.2, 1.0, open); }
  if (grid == 1) { shelter = mix(0.55, 1.0, open); }
  var wavelength = ocean_WAVELENGTH[grid];
  if (grid == 0) { wavelength = ocean_params.sea.z; }
  if (grid < 2) {
    // Waves break before they are much higher than 0.6 of the depth.
    let room = max(0.6 * depth / max(ocean_params.sea.y, 0.1), 0.0);
    shelter *= room / sqrt(sqrt(1.0 + room * room * room * room));
  }
  // Metal's tanh gives NaN for large arguments, and deep water is thousands of wavelengths.
  return shelter * tanh(clamp(ocean_TAU * depth / wavelength, 0.0, 10.0));
}

fn ocean_displace(offset: vec3f, vertical: vec3f, distance: f32, depth: f32) -> vec3f {
  // The spacing of the terrain's vertices; it must depend on the arguments only.
  let spacing = max(0.75, distance * 0.01);
  let top = log2(f32(ocean_N));
  var d = vec3f(0.0);
  for (var g = 0; g < 4; g++) {
    // The reference samples with gradients twice the vertex spacing. The last mip is the mean, zero.
    let lod = max(log2(2.0 * spacing * f32(ocean_N) / ocean_params.grid[g].z), 0.0);
    let weight = ocean_shallow(g, depth) * ocean_params.e1.w;
    if (lod >= top || weight <= 0.0) { continue; }
    let uv = ocean_uv(offset, g);
    let height = textureSampleLevel(ocean_waves, ocean_repeat, uv, 0, lod)[g];
    let chop = textureSampleLevel(ocean_waves, ocean_repeat, uv, 3 + g / 2, lod);
    d += weight * vec3f(select(chop.xy, chop.zw, g % 2 == 1), height);
  }
  let basis = ocean_basis(vertical);
  let bound = ocean_params.more.x;
  return basis.x * d.x + basis.y * d.y + vertical * clamp(d.z, -bound, bound);
}

struct ocean_Surface {
  normal: vec3f,
  wind: vec3f,
  variance: vec2f,
  foam: f32,
}

fn ocean_hash(cell: vec2i) -> f32 {
  let n = bitcast<vec2u>(cell) * vec2u(0x8da6b343u, 0xd8163841u);
  var h = (n.x ^ n.y) * 0x2c1b3c6du;
  h ^= h >> 15u;
  h *= 0x297a2d39u;
  return f32(h >> 8u) / 16777216.0;
}

// Value noise that repeats every `period` cells, so that it wraps with its grid.
fn ocean_noise(p: vec2f, period: vec2i) -> f32 {
  let low = floor(p);
  let t = p - low;
  let u = t * t * (3.0 - 2.0 * t);
  let a = ((vec2i(low) % period) + period) % period;
  let b = (a + 1) % period;
  return mix(mix(ocean_hash(a), ocean_hash(vec2i(b.x, a.y)), u.x), mix(ocean_hash(vec2i(a.x, b.y)), ocean_hash(b), u.x), u.y);
}

// Torn lace in [0, 1], longer across the wind than along it. The integer axes (3, 2) lie along the
// wind and keep the noise periodic in `uv`.
fn ocean_lace(uv: vec2f) -> f32 {
  let w = fract(uv);
  let q = vec2f(3.0 * w.x + 2.0 * w.y, 3.0 * w.y - 2.0 * w.x);
  let broad = ocean_noise(q * vec2f(64.0, 24.0), vec2i(64, 24));
  let fine = ocean_noise(q * vec2f(192.0, 96.0) + 2.0 * broad, vec2i(192, 96));
  let ridge = 1.0 - abs(2.0 * fine - 1.0);
  return smoothstep(0.45, 1.05, 0.55 * ridge + 0.65 * broad);
}

fn ocean_surface(offset: vec3f, vertical: vec3f, dx: vec3f, dy: vec3f, depth: f32) -> ocean_Surface {
  let ux = ocean_plane(dx);
  let uy = ocean_plane(dy);
  var slope = vec2f(0.0);
  // Slopes of the two finest grids, which tear the shore wash.
  var grain = 0.0;
  // Share of the slope variance that the depth leaves.
  var kept = 0.0;
  for (var g = 0; g < 4; g++) {
    let grid = ocean_params.grid[g];
    let shallow = ocean_shallow(g, depth);
    kept += grid.w * shallow * shallow;
    if (ocean_params.e1.w > 0.0) {
      let texel = textureSampleGrad(ocean_waves, ocean_repeat, ocean_uv(offset, g), 1 + g / 2, ux / grid.z, uy / grid.z);
      let s = shallow * select(texel.xy, texel.zw, g % 2 == 1);
      slope += s;
      if (g >= 2) { grain += s.x; }
    }
  }

  let a = dot(ux, ux);
  let b = dot(ux, uy);
  let c = dot(uy, uy);
  let at = vec3f(pow(a / 10.0, 0.25), 0.5 + 0.5 * b * inverseSqrt(max(a * c, 1e-20)), pow(c / 10.0, 0.25));
  let variance = max(kept * ocean_params.sea.w * textureSampleLevel(ocean_slopeVariance, ocean_clamp, at, 0.0).xy, vec2f(2e-5));

  var foam = 0.0;
  if (depth < 1.2) {
    // The wash runs up and draws back, out of step along the shore.
    let uv = ocean_uv(offset, 1);
    let phase = ocean_TAU * (fract(ocean_params.e2.w * 0.17) + ocean_noise(fract(uv) * 30.0, vec2i(30)));
    let reach = 0.45 + 0.3 * sin(phase);
    let detail = 1.0 - smoothstep(0.2, 1.2, sqrt(length(cross(dx, dy))));
    let torn = mix(0.55, ocean_lace(uv * 8.0) * 1.8 + 3.0 * grain, detail);
    let front = smoothstep(reach - 0.25, reach, depth) * (1.0 - smoothstep(reach, reach + 0.12, depth));
    let behind = 0.3 * (1.0 - smoothstep(0.0, reach, depth));
    foam = clamp(max(front + behind, 0.0) * max(torn, 0.0), 0.0, 1.0);
  }

  let basis = ocean_basis(vertical);
  let normal = normalize(vertical - basis.x * slope.x - basis.y * slope.y);
  return ocean_Surface(normal, basis.x, variance, foam);
}
